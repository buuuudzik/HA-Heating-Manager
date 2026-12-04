import {createServer} from 'node:http'
import {chmod,copyFile,lstat,mkdir,readFile,unlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {createHomeAssistant} from './home-assistant.mjs'
import {createRuntime} from './runtime.mjs'

const root = dirname(fileURLToPath(import.meta.url))
const home = '/homeassistant'
const web = new Map([
  ['/', ['index.html','text/html']],
  ['/app.js',['app.js','application/javascript']],
  ['/calibration-editor.js',['calibration-editor.js','application/javascript']],
  ['/entity-fields.js',['entity-fields.js','application/javascript']],
  ['/zone-editor.js',['zone-editor.js','application/javascript']],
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

async function install() {
  const cards = join(home,'www','heating_manager')
  const integration = join(home,'custom_components','heating_manager')
  await mkdir(cards,{recursive:true})
  await mkdir(integration,{recursive:true})
  await copyFile(join(root,'web','heating-manager.js'),join(cards,'heating-manager.js'))
  for (const file of ['manifest.json','__init__.py']) {
    await copyFile(join(root,'custom_components','heating_manager',file),join(integration,file))
  }
}

function stream(runtime,response) {
  response.writeHead(200,{'Content-Type':'application/x-ndjson','Cache-Control':'no-store','X-Accel-Buffering':'no'})
  let previous
  const send = state => {
    const line = JSON.stringify(state)+'\n'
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

export function createApp(runtime,ha,{local = false, ingress = '172.30.32.2', dev = false} = {}) {
  return createServer(async (request,response) => {
    if (!local && request.socket.remoteAddress !== ingress) return json(response,403,{error:'Brak dostępu.'})
    const url = new URL(request.url,'http://localhost')
    const {pathname} = url
    const {method} = request
    try {
      if (method === 'GET' && pathname === '/api/live') return stream(runtime,response)
      if (method === 'GET' && pathname === '/api/state') return json(response,200,runtime.view())
      if (!local && method === 'GET' && pathname === '/api/configuration') {
        return json(response,200,{revision:runtime.view().revision,config:runtime.backup()})
      }
      if (!local && method === 'GET' && pathname === '/api/calibration') {
        const {zones,calibration,automation} = runtime.backup()
        return json(response,200,{revision:runtime.view().revision,zones,calibration,enabled:automation.calibration})
      }
      if (!local && method === 'GET' && pathname === '/api/entities') return json(response,200,runtime.entityCatalog())
      if (!local && method === 'GET' && pathname === '/api/backup') return json(response,200,runtime.backup())
      if (!local && method === 'POST' && pathname === '/api/install') {
        if (dev) throw new Error('Instalacja kart jest dostępna w dodatku HA.')
        await install()
        return json(response,200,{ok:true})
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
        const allowed = local ? ['mode','data'] : ['mode','data','automation','import','migrate','configuration','calibration','helper']
        if (allowed.includes(operation)) {
          if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
            return json(response,415,{error:'Oczekiwano application/json.'})
          }
          const data = await body(request)
          return json(response,200,operation === 'helper'
            ? await runtime.createHelper(data) : await runtime.mutate(operation,data))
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
