import {test} from 'node:test'
import assert from 'node:assert/strict'
import {chmod,mkdtemp,readFile,rm,stat,symlink,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {enableIntegrationConfig,integrationConfigStatus,integrationEntry} from '../integration-config.mjs'
import {createApp} from '../server.mjs'

test('adds the top-level entry once with a comment and preserves the exact existing YAML and permissions', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-yaml-'))
  const file = join(temp,'configuration.yaml')
  const original = [
    '# Existing Home Assistant settings','default_config:','homeassistant:','  customize: !include customize.yaml',
    'automation: !include automations.yaml','example:','  heating_manager: false',
  ].join('\r\n')+'\r\n'
  try {
    await writeFile(file,original)
    await chmod(file,0o640)
    assert.deepEqual(await integrationConfigStatus(file),{configured:false})
    assert.deepEqual(await enableIntegrationConfig(file),{configured:true,changed:true})
    assert.match(await readFile(file,'utf8'),/^# Exposes Heating Manager schedule and calibration status to Home Assistant dashboard cards over WebSocket\.\r?$/m)
    const after = original+'\r\n'+integrationEntry.replaceAll('\n','\r\n')+'\r\n'
    assert.equal(await readFile(file,'utf8'),after)
    assert.equal((await stat(file)).mode & 0o777,0o640)
    assert.deepEqual(await enableIntegrationConfig(file),{configured:true,changed:false})
    assert.equal(await readFile(file,'utf8'),after)
  } finally {
    await rm(temp,{recursive:true,force:true})
  }
})

test('inserts before the YAML document terminator and rejects files requiring manual editing', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-yaml-'))
  const file = join(temp,'configuration.yaml')
  try {
    const terminated = '---\ndefault_config:\n... # end\n'
    await writeFile(file,terminated)
    await enableIntegrationConfig(file)
    assert.equal(await readFile(file,'utf8'),'---\ndefault_config:\n\n'+integrationEntry+'\n... # end\n')
    for (const original of ['{default_config: null}\n','- item\n','default_config: [\n','---\nfoo: bar\n---\nqux: null\n']) {
      await writeFile(file,original)
      await assert.rejects(enableIntegrationConfig(file))
      assert.equal(await readFile(file,'utf8'),original)
    }
    const original = 'heating_manager: {} # existing\n'
    await writeFile(file,original)
    const linked = join(temp,'linked.yaml')
    await symlink(file,linked)
    await assert.rejects(enableIntegrationConfig(linked),/zwykłym plikiem/)
    assert.equal(await readFile(file,'utf8'),original)
  } finally {
    await rm(temp,{recursive:true,force:true})
  }
})

test('widget endpoints synchronize files, provide the hashed resource and serialize concurrent YAML edits', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-widgets-'))
  let loaded = false
  const server = createApp({}, {async call(type) {
    assert.equal(type,'heating_manager/widget_info')
    if (!loaded) throw Object.assign(new Error('Unknown command'),{code:'unknown_command'})
    return {accessVersion:3}
  }}, {configDirectory:temp,ingress:'127.0.0.1'})
  try {
    await writeFile(join(temp,'configuration.yaml'),'default_config:\n')
    await new Promise((resolve,reject) => {
      server.once('error',reject)
      server.listen(0,'127.0.0.1',resolve)
    })
    const url = 'http://127.0.0.1:'+server.address().port+'/api/cards/'
    const request = async (path,options) => {
      const result = await fetch(url+path,options)
      assert.equal(result.status,200)
      return result.json()
    }
    const post = {method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}
    const missing = await request('status')
    assert.equal(missing.state,'missing')
    assert.equal(missing.resource,'/local/heating_manager/heating-manager.js')
    assert.deepEqual(await request('install',post),{...missing,state:'current',coreState:'restart'})
    const widgetDirectory = join(temp,'www','heating_manager')
    const {version} = JSON.parse(await readFile(join(widgetDirectory,'version.json'),'utf8'))
    assert.match(version,/^[a-f0-9]{16}$/)
    assert.match(await readFile(join(widgetDirectory,'heating-manager.js'),'utf8'),/cache:'no-store'/)
    assert.ok((await readFile(join(widgetDirectory,'card-'+version+'.js'))).length > 0)
    await writeFile(join(temp,'custom_components','heating_manager','__init__.py'),'old')
    assert.equal((await request('status')).state,'outdated')
    await request('install',post)
    assert.equal((await request('status')).coreState,'restart')
    loaded = true
    assert.equal((await request('status')).coreState,'current')
    const results = await Promise.all([request('integration-config',post),request('integration-config',post)])
    assert.equal(results.filter(result => result.changed).length,1)
    assert.ok(results.every(result => result.configured && result.entry === integrationEntry))
    assert.equal((await request('integration-config')).configured,true)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await rm(temp,{recursive:true,force:true})
  }
})

test('dashboard timer endpoint forwards the selected output and hides heater input history',async t=>{
  const state={revision:'r',heaters:[{inputs:['private']}],heaterStatus:[{
    output:'switch.towel',name:'Bath',minutes:120,until:123,actual:'on',signals:['private'],temperature:'sensor.private',
  }]}
  const calls=[]
  const server=createApp({view:()=>state,mutate:async (operation,data)=>{calls.push({operation,data});return state}}, {},{local:true})
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
  t.after(()=>{server.closeAllConnections();server.close()})
  const url='http://127.0.0.1:'+server.address().port+'/api/'
  const data={output:'switch.towel',action:'restart',revision:'r'}
  const post={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)}
  for(const response of [await fetch(url+'state'),await fetch(url+'heater-timer',post)]) {
    const view=await response.json()
    assert.equal(view.widgetHeaters[0].output,data.output)
    assert.equal(view.widgetHeaters[0].until,123)
    assert.doesNotMatch(JSON.stringify(view),/private/)
  }
  assert.deepEqual(calls,[{operation:'heater-timer',data}])
  assert.equal((await fetch(url+'heaters',post)).status,404)
})
