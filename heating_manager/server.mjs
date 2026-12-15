import {createServer} from 'node:http'
import {chmod,lstat,mkdir,readFile,unlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createHomeAssistant} from './home-assistant.mjs'
import {createRuntime} from './runtime.mjs'
import {enableIntegrationConfig,integrationConfigStatus,integrationEntry} from './integration-config.mjs'
import {installWidgets,refreshInstalledWidgets,widgetStatus} from './widget-files.mjs'

const appVersion = readFile(new URL('./config.yaml', import.meta.url), 'utf8')
  .then(config => config.match(/^version:\s*["']?([\w.+-]+)/m)?.[1] ?? null)
  .catch(() => null)

const root = dirname(fileURLToPath(import.meta.url))
const home = '/homeassistant'
const web = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js',['app.js','application/javascript']],
  ['/locale.js',['locale.js','application/javascript']],
  ['/translations.js',['translations.js','application/javascript']],
  ['/calibration-editor.js',['calibration-editor.js','application/javascript']],
  ['/entity-fields.js',['entity-fields.js','application/javascript']],
  ['/demand.js',['demand.js','application/javascript']],
  ['/zone-editor.js',['zone-editor.js','application/javascript']],
  ['/widget-setup.js',['widget-setup.js','application/javascript']],
  ['/style.css',['style.css','text/css']],
  ['/heating-manager.js',['heating-manager.js','application/javascript']],
])
const json = (response,status,data) => {
  response.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'})
  response.end(JSON.stringify(data))
}

async function body(request) {
  const buffers = []
  let size = 0
  for await (const buffer of request) {
    size += buffer.length
    if (size > 1024 * 1024) throw new Error('Plik przekracza 1 MB.')
    buffers.push(buffer)
  }
  return JSON.parse(Buffer.concat(buffers))
}

function panelState(state,local) {
  if (!local) return state
  const {heaters,heaterStatus,...rest} = state
  // Only the socket bridge needs the dashboard projection. Never include input history.
  rest.widgetHeaters = (heaterStatus ?? []).map(({output,name,minutes,actual,until,blocked,stopping,error}) =>
    ({output,name,minutes,actual,until,blocked,stopping,failed:!!error}))
  return rest
}

function stream(runtime,response,local) {
  response.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Accel-Buffering':'no'})
  let previous
  const send = state => {
    const line = JSON.stringify(panelState(state,local))+'\n'
    if (line === previous) return
    if (response.writableLength > 1024 * 1024) {
      response.destroy()
      return
    }
    previous = line
    response.write(line)
  }
  const heartbeat = setInterval(() => response.write('\n'),15000)
  const unsubscribe = runtime.subscribe(send)
  response.on('close',() => {
    clearInterval(heartbeat)
    unsubscribe()
  })
}

export function createApp(runtime,ha,{local = false, ingress = '172.30.32.2', dev = false, configDirectory = home} = {}) {
  const probeWidgets = ha.call ? ()=>ha.call('heating_manager/widget_info') : undefined
  const haConfiguration = join(configDirectory,'configuration.yaml')
  let pendingConfiguration = Promise.resolve(), pendingInstall = Promise.resolve()
  return createServer(async (request,response) => {
    if (!local && request.socket.remoteAddress !== ingress) return json(response,403,{error:'Brak dostępu.'})
    const url = new URL(request.url,'http://localhost')
    const {pathname} = url
    const {method} = request
    try {
      if (method === 'GET' && pathname === '/api/version') return json(response,200,{version:await appVersion})
      if (method === 'GET' && pathname === '/api/live') return stream(runtime,response,local)
      if (method === 'GET' && pathname === '/api/state') return json(response,200,panelState(runtime.view(),local))
      if (!local && method === 'GET' && pathname === '/api/configuration') {
        return json(response,200,{revision:runtime.view().revision,config:runtime.backup()})
      }
      if (!local && method === 'GET' && pathname === '/api/calibration') {
        const {zones,calibration,automation} = runtime.backup()
        return json(response,200,{revision:runtime.view().revision,zones,calibration,enabled:automation.calibration})
      }
      if (!local && method === 'GET' && pathname === '/api/entities') return json(response,200,runtime.entityCatalog())
      if (!local && method === 'GET' && pathname === '/api/backup') return json(response,200,runtime.backup())
      if (!local && method === 'GET' && pathname === '/api/cards/status') {
        return json(response,200,await widgetStatus(configDirectory,probeWidgets))
      }
      if (!local && method === 'GET' && pathname === '/api/cards/integration-config') {
        const status = dev ? {configured:false} : await integrationConfigStatus(haConfiguration)
        return json(response,200,{...status,entry:integrationEntry,editable:!dev})
      }
      if (!local && method === 'POST' && ['/api/cards/install','/api/cards/integration-config'].includes(pathname)) {
        if (dev) throw new Error('Instalacja kart jest dostępna w dodatku HA.')
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          return json(response,415,{error:'Oczekiwano application/json.'})
        }
        await body(request)
        if (pathname === '/api/cards/install') {
          const install = pendingInstall.then(() => installWidgets(configDirectory,probeWidgets))
          pendingInstall = install.catch(() => {})
          return json(response,200,await install)
        }
        const write = pendingConfiguration.then(() => enableIntegrationConfig(haConfiguration))
        pendingConfiguration = write.catch(() => {})
        return json(response,200,{...await write,entry:integrationEntry,editable:true})
      }
      if (!local && method === 'GET' && pathname.startsWith('/api/history/period/')) {
        const date = Date.parse(decodeURIComponent(pathname.slice('/api/history/period/'.length)))
        const end = Date.parse(url.searchParams.get('end_time'))
        const ids = (url.searchParams.get('filter_entity_id') ?? '').split(',')
        const allowed = new Set(runtime.historyEntities())
        if (!ids.every(id => allowed.has(id)) || !Number.isFinite(date) || !Number.isFinite(end) ||
            end < date || end-date > 35*86400000) throw new Error('Nieprawidłowy zakres lub encje historii.')
        const params = new URLSearchParams({filter_entity_id:ids.join(','),end_time:new Date(end).toISOString()})
        for (const key of ['significant_changes_only','minimal_response','no_attributes']) {
          if (url.searchParams.has(key)) params.set(key,url.searchParams.get(key))
        }
        return json(response,200,await ha.request('history/period/'+encodeURIComponent(new Date(date).toISOString())+'?'+params))
      }
      if (method === 'POST' && pathname.startsWith('/api/')) {
        const operation = pathname.slice(5)
        const allowed = local ? ['mode','data','zone-override','heater-timer'] : ['mode','data','zone-override','automation','widget-access','import','migrate','configuration','calibration','heaters','heater-timer','helper']
        if (allowed.includes(operation)) {
          if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
            return json(response,415,{error:'Oczekiwano application/json.'})
          }
          const data = await body(request)
          return json(response,200,operation === 'helper'
            ? await runtime.createHelper(data) : panelState(await runtime.mutate(operation,data),local))
        }
      }
      if (!local && method === 'GET' && web.has(pathname)) {
        const [file,mime] = web.get(pathname)
        const content = await readFile(join(root,'web',file))
        response.writeHead(200,{'Content-Type':mime+'; charset=utf-8','Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'})
        return response.end(content)
      }
      return json(response,404,{error:'Nie znaleziono zasobu.'})
    } catch (error) {
      return json(response,400,{error:error.message})
    }
  })
}

function listen(server,...args) {
  return new Promise((resolve,reject) => {
    server.once('error',reject)
    server.listen(...args,() => {
      server.removeListener('error',reject)
      resolve()
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dev = process.env.HEATING_MANAGER_DEV === '1'
  const ha = createHomeAssistant({token:process.env.SUPERVISOR_TOKEN,core:process.env.HEATING_MANAGER_HA_URL})
  const runtime = await createRuntime({ha,file:process.env.HEATING_MANAGER_DATA ?? '/data/heating-manager.json'})
  const http = createApp(runtime,ha,dev ? {ingress:'127.0.0.1',dev} : {})
  let local
  if (!dev) {
    const socket = join(home,'.heating_manager','cards.sock')
    await mkdir(dirname(socket),{recursive:true})
    try {
      if (!(await lstat(socket)).isSocket()) throw new Error('Ścieżka kart jest zajęta.')
      await unlink(socket)
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    local = createApp(runtime,ha,{local:true})
    await listen(local,socket)
    await chmod(socket,0o600)
    try {
      await refreshInstalledWidgets(home)
    } catch (error) {
      if (error.code !== 'ENOENT') console.warn('Heating Manager cards:',error.message)
    }
  }
  await listen(http,8099,dev ? '127.0.0.1' : '0.0.0.0')
  for (const signal of ['SIGINT','SIGTERM']) process.once(signal,async () => {
    for (const server of [http,local].filter(Boolean)) {
      server.close()
      server.closeAllConnections()
    }
    await runtime.stop()
  })
}
