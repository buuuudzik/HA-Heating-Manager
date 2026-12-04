import {test} from 'node:test'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRuntime} from '../runtime.mjs'
import {createApp} from '../server.mjs'

const template = JSON.parse(await readFile(new URL('../../examples/basic.json',import.meta.url)))
const at = Date.parse('2026-12-04T06:30:00Z')
const climate = template.zones[0].climate
const thermostat = {entity_id:climate,state:'heat',attributes:{temperature:19,current_temperature:18}}
const schedule = {office:{fri:Array.from({length:96},(_,slot) => slot === 30 ? 22 : 17)}}
const legacy = {
  migration:{modeEntity:'input_select.heating_mode',scheduleEntity:'input_boolean.heating_data'},
  entities:[
    {entity_id:'input_select.heating_mode',state:'schedule'},
    {entity_id:'input_boolean.heating_data',state:'on',attributes:{
      schedule,zoneSettings:{office:{cozyBoost:3}},
      suggestionSettings:{suggestOn:{enabled:true,outdoorTemperatureThreshold:10}},
    }},
    thermostat,
    {entity_id:'sensor.office_temperature',state:'20',attributes:{unit_of_measurement:'°C'}},
    {entity_id:'number.office_temperature_calibration',state:'0',
      last_changed:'2026-12-03T00:00:00Z',attributes:{min:-20,max:20,step:0.1}},
  ],
}

function mock() {
  let handlers
  const requests = []
  return {
    requests,
    connect(callbacks) {handlers = callbacks;return () => {}},
    request(path,data) {requests.push({path,data});return []},
    socketSnapshot(states) {handlers.snapshot(states,'Europe/Warsaw',{unit_system:{temperature:'°C'}})},
    socketEvent(state) {handlers.event({event_type:'state_changed',data:{entity_id:state.entity_id,new_state:state}})},
  }
}

test('migrates the Node-RED schedule, evaluates local time and persists state without writing helper entities', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-'))
  const file = join(temp,'data.json')
  const ha = mock()
  let runtime = await createRuntime({ha,file,now:() => at})
  try {
    ha.socketSnapshot(legacy.entities)
    const update = (operation,body = {}) => runtime.mutate(operation,{revision:runtime.view().revision,...body})
    await update('import',{config:{...template,migration:legacy.migration}})
    const migrated = await update('migrate')
    assert.equal(migrated.mode,'schedule')
    assert.equal(migrated.zoneSettings.office.cozyBoost,3)
    assert.equal(migrated.suggestionSettings.suggestOn.enabled,true)
    assert.equal(migrated.heating.zones.office.targetTemperature,22)
    assert.equal(migrated.schedule.office.thu.length,96)
    assert.equal(ha.requests.length,0)
    assert.equal(migrated.calibration['number.office_temperature_calibration'].status,'paused')

    const active = await update('automation',{automation:{schedule:true,calibration:true}})
    assert.deepEqual(ha.requests,[
      {path:'services/climate/set_temperature',data:{entity_id:climate,temperature:22}},
      {path:'services/number/set_value',data:{entity_id:'number.office_temperature_calibration',value:2}},
    ])
    await update('mode',{mode:'cozy'})
    await assert.rejects(runtime.mutate('data',{revision:active.revision,data:{schedule:{}}}),/zmieniły/)
    assert.equal(runtime.view().modeHistory.at(-1).mode,'cozy')
    assert.equal(runtime.backup().schedule.office.fri[30],22)

    await runtime.stop()
    runtime = await createRuntime({ha:mock(),file,now:() => at+1000})
    assert.equal(runtime.view().mode,'cozy')
    assert.equal(runtime.view().schedule.office.fri[30],22)
    assert.equal(runtime.view().calibration['number.office_temperature_calibration'].lastSentOffset,2)
  } finally {
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('card socket exposes live diagnostics and restricts writes to modes, room overrides and schedule data', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-web-'))
  const ha = mock()
  const runtime = await createRuntime({ha,file:join(temp,'data.json'),now:() => at})
  const server = createApp(runtime,ha,{local:true})
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const base = 'http://127.0.0.1:'+server.address().port+'/api/'
  const post = (path,body) => fetch(base+path,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  })
  try {
    ha.socketSnapshot([])
    const response = await fetch(base+'live')
    const reader = response.body.getReader()
    const {value} = await reader.read()
    assert.equal(JSON.parse(new TextDecoder().decode(value)).connected,true)
    await reader.cancel()
    assert.equal((await post('automation',{})).status,404)
    const result = await post('mode',{revision:runtime.view().revision,mode:'vacation'})
    assert.equal(result.status,200)
    assert.equal((await result.json()).mode,'vacation')
    await runtime.mutate('import',{revision:runtime.view().revision,config:{...template,mode:'schedule'}})
    const room = await post('zone-override',{revision:runtime.view().revision,zone:'office',action:'comfort'})
    assert.equal(room.status,200)
    assert.equal((await room.json()).zoneOverrides.office.mode,'cozy')
    assert.equal((await post('data',{revision:runtime.view().revision,data:{schedule:{office:{mon:[20]}}}})).status,400)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('turns the radiator off once and waits for it to turn back on before setting a temperature', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-power-'))
  const ha = mock()
  const runtime = await createRuntime({ha,file:join(temp,'data.json'),now:() => at})
  try {
    ha.socketSnapshot([thermostat])
    const update = (operation,body) => runtime.mutate(operation,{revision:runtime.view().revision,...body})
    await update('import',{config:template})
    await update('automation',{automation:{schedule:true,calibration:false}})
    assert.deepEqual(ha.requests.map(request => request.path),['services/climate/turn_off'])
    ha.socketEvent({...thermostat,state:'off'})
    await update('mode',{mode:'vacation'})
    await update('mode',{mode:'vacation'})
    assert.deepEqual(ha.requests.map(request => request.path),['services/climate/turn_off','services/climate/turn_on'])
    ha.socketEvent(thermostat)
    await update('mode',{mode:'vacation'})
    assert.deepEqual(ha.requests.at(-1),{path:'services/climate/set_temperature',data:{entity_id:climate,temperature:12}})
  } finally {
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('the ingress panel can load and restore a backup before Home Assistant connects', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-ingress-'))
  const ha = mock()
  const runtime = await createRuntime({ha,file:join(temp,'data.json'),now:() => at})
  const server = createApp(runtime,ha,{ingress:'127.0.0.1',dev:true})
  await new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(0,'127.0.0.1',resolve)
  })
  const base = 'http://127.0.0.1:'+server.address().port+'/api/'
  try {
    const response = await fetch(base+'state')
    assert.equal(response.status,200)
    const snapshot = await response.json()
    assert.equal(snapshot.connected,false)
    const restore = await fetch(base+'import',{
      method:'POST',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({revision:snapshot.revision,config:template}),
    })
    assert.equal(restore.status,200)
    const imported = await restore.json()
    assert.equal(imported.zoneCount,1)
    assert.deepEqual(imported.automation,{schedule:false,calibration:false})
    const backup = await (await fetch(base+'backup')).json()
    assert.deepEqual(backup.zones,template.zones)
    assert.equal(ha.requests.length,0)
  } finally {
    server.closeAllConnections()
    await new Promise(resolve => server.close(resolve))
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('suggests entities, creates a Home Assistant numeric helper and links it without replacing the schedule', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-zones-'))
  const ha = mock()
  const helper = {entity_id:'input_number.office_temperature_2',state:'21',attributes:{
    friendly_name:'Office manual temperature',unit_of_measurement:'°C',
  }}
  const calls = []
  ha.call = async (type,data) => {
    calls.push({type,data})
    if (type === 'input_number/create') return {id:'office_temperature'}
    if (type === 'get_states') return [...legacy.entities,helper]
    throw new Error('Unexpected call '+type)
  }
  const runtime = await createRuntime({ha,file:join(temp,'data.json'),now:() => at})
  try {
    ha.socketSnapshot(legacy.entities)
    const update = (operation,body) => runtime.mutate(operation,{revision:runtime.view().revision,...body})
    await update('import',{config:{...template,schedule}})
    const initialRevision = runtime.view().revision
    assert.ok(runtime.entityCatalog().some(entity => entity.id === climate))
    const result = await runtime.createHelper({kind:'temperature',name:'Office manual temperature',value:21})
    assert.equal(result.id,helper.entity_id)
    assert.deepEqual(calls[0],{type:'input_number/create',data:{
      name:'Office manual temperature',mode:'box',initial:21,min:-60,max:100,step:0.1,
      unit_of_measurement:'°C',icon:'mdi:thermometer',
    }})
    assert.equal(runtime.view().revision,initialRevision)
    const zones = [{...template.zones[0],name:'Renamed office',temperatureSensor:result.id}]
    const changed = await update('configuration',{
      outdoorTemperature:result.id,zones,calibrationZones:template.calibration.zones,
    })
    assert.equal(changed.heating.zones.office.name,'Renamed office')
    assert.equal(changed.heating.zones.office.currentTemperature,21)
    assert.equal(changed.heating.outdoorTemperature.temperature,21)
    assert.equal(changed.schedule.office.fri[30],22)
    assert.ok(runtime.historyEntities().includes(result.id))
    await assert.rejects(runtime.createHelper({kind:'percentage',name:'Valve',value:120}),/wartość/)
    assert.equal(calls.length,2)
  } finally {
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('calibrates multiple heads in one room while a heating command is still waiting', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-independent-'))
  const ha = mock()
  const send = ha.request
  let releaseSchedule
  let scheduleStarted
  const started = new Promise(resolve => {scheduleStarted = resolve})
  ha.request = (path,data) => {
    const result = send(path,data)
    if (path === 'services/climate/set_temperature' && data.temperature === 12) {
      return new Promise(resolve => {
        releaseSchedule = resolve
        scheduleStarted()
      })
    }
    return result
  }
  const sensor = {entity_id:'sensor.office_temperature',state:'20',attributes:{unit_of_measurement:'°C'}}
  const devices = ['a','b','c'].map((suffix,index) => ({
    name:'Office '+suffix,zoneKey:'office',entityId:'climate.office_'+suffix,remoteTempEntityId:sensor.entity_id,
    calibrationEntityId:'number.offset_'+suffix,enabled:index < 2,
  }))
  const states = [sensor,{...thermostat,attributes:{temperature:20,current_temperature:20}},
    ...devices.flatMap(device => [
      {entity_id:device.entityId,state:'heat',attributes:{current_temperature:20}},
      {entity_id:device.calibrationEntityId,state:'0',attributes:{min:-20,max:20,step:1},
        last_changed:'2026-12-03T00:00:00Z'},
    ]),
  ]
  const runtime = await createRuntime({ha,file:join(temp,'data.json'),now:() => at})
  let mutation
  try {
    ha.socketSnapshot(states)
    const update = (operation,body) => runtime.mutate(operation,{revision:runtime.view().revision,...body})
    await update('import',{config:{...template,mode:'schedule',calibration:{zones:[]}}})
    await update('automation',{automation:{schedule:true,calibration:false}})
    const calibration = await update('calibration',{
      devices,enabled:true,settings:runtime.backup().calibration.settings,
    })
    assert.deepEqual(Object.keys(calibration.heating.zones),['office'])
    assert.equal(calibration.calibration['number.offset_c'].status,'disabled')
    assert.equal(runtime.entityCatalog().find(entity => entity.id === sensor.entity_id).state,'20')

    mutation = update('mode',{mode:'vacation'})
    await Promise.race([started,delay(2500,undefined,{ref:false}).then(() => {throw new Error('Schedule command did not start')})])
    const calibrated = new Promise(resolve => {
      const unsubscribe = runtime.subscribe(state => {
        if (state.calibration['number.offset_a']?.status === 'command_sent' &&
            state.calibration['number.offset_b']?.status === 'command_sent') {
          unsubscribe()
          resolve()
        }
      })
    })
    ha.socketEvent({...sensor,state:'22'})
    await Promise.race([calibrated,delay(2500,undefined,{ref:false}).then(() => {throw new Error('Independent calibration did not finish')})])
    assert.deepEqual(ha.requests.filter(({path}) => path === 'services/number/set_value').map(({data}) => data),
      [{entity_id:'number.offset_a',value:2},{entity_id:'number.offset_b',value:2}])
    releaseSchedule()
    await mutation
    assert.equal(runtime.backup().calibration.zones.length,3)
  } finally {
    releaseSchedule?.()
    await mutation?.catch(() => {})
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})

test('room overrides apply comfort, timed off and indefinite off independently of the global mode', async () => {
  const temp = await mkdtemp(join(tmpdir(),'heating-manager-room-'))
  const file = join(temp,'data.json')
  let clock = at
  let ha = mock()
  let runtime = await createRuntime({ha,file,now:() => clock})
  const other = {entity_id:'climate.bedroom',state:'heat',attributes:{temperature:19}}
  const officeOff = {...thermostat,state:'off'}
  const update = (operation,body) => runtime.mutate(operation,{revision:runtime.view().revision,...body})
  const override = action => update('zone-override',{zone:'office',action})
  const officeRequests = () => ha.requests.filter(({data}) => data.entity_id === climate)
  const input = {
    ...template,mode:'schedule',
    zones:[template.zones[0],{...template.zones[0],key:'bedroom',name:'Bedroom',climate:other.entity_id}],
    schedule:{office:{fri:Array(96).fill(22),sat:Array(96).fill(18)},bedroom:{fri:Array(96).fill(19),sat:Array(96).fill(19)}},
  }
  try {
    ha.socketSnapshot([thermostat,other])
    await update('import',{config:input})
    await update('automation',{automation:{schedule:true,calibration:false}})
    const comfort = await override('comfort')
    assert.equal(comfort.mode,'schedule')
    assert.equal(comfort.zoneOverrides.office.until,at + 4*3600000)
    assert.equal(comfort.heating.zones.office.mode,'cozy')
    assert.equal(comfort.heating.zones.office.targetTemperature,24)
    assert.equal(comfort.heating.zones.bedroom.targetTemperature,19)
    assert.equal(officeRequests().at(-1).data.temperature,24)

    await update('mode',{mode:'off'})
    assert.equal(runtime.view().heating.zones.office.mode,'off')
    await assert.rejects(override('comfort'),/globalny/)
    ha.socketSnapshot([thermostat,other])
    await update('mode',{mode:'schedule'})
    clock += 4*3600000
    await update('mode',{mode:'schedule'})
    assert.equal(runtime.view().zoneOverrides.office,undefined)
    assert.equal(runtime.view().heating.zones.office.targetTemperature,22)

    const timed = await override('off24')
    assert.equal(timed.zoneOverrides.office.until,clock + 24*3600000)
    assert.equal(timed.heating.zones.office.mode,'off')
    assert.equal(timed.heating.zones.bedroom.mode,'schedule')
    assert.equal(officeRequests().at(-1).path,'services/climate/turn_off')
    ha.socketEvent(officeOff)
    await update('mode',{mode:'schedule'})
    await runtime.stop()

    ha = mock()
    runtime = await createRuntime({ha,file,now:() => clock})
    assert.equal(runtime.view().zoneOverrides.office.until,clock + 24*3600000)
    ha.socketSnapshot([officeOff,other])
    await update('mode',{mode:'schedule'})
    assert.equal(officeRequests().length,0)
    clock += 24*3600000
    await update('mode',{mode:'schedule'})
    assert.equal(runtime.view().zoneOverrides.office,undefined)
    assert.equal(officeRequests().at(-1).path,'services/climate/turn_on')
    ha.socketEvent(thermostat)
    await update('mode',{mode:'schedule'})
    assert.equal(officeRequests().at(-1).data.temperature,18)

    await override('off')
    ha.socketEvent(officeOff)
    await update('mode',{mode:'schedule'})
    clock += 7*24*3600000
    assert.equal((await update('mode',{mode:'schedule'})).zoneOverrides.office.until,null)
    assert.equal((await override('clear')).zoneOverrides.office,undefined)
    assert.equal(officeRequests().at(-1).path,'services/climate/turn_on')
    await assert.rejects(update('zone-override',{zone:'outside',action:'off'}),/strefa/)
  } finally {
    await runtime.stop()
    await rm(temp,{recursive:true,force:true})
  }
})
