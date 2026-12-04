import {fork} from 'node:child_process'
import {readFile,rename,writeFile,mkdir} from 'node:fs/promises'
import {dirname} from 'node:path'

const keyFor = zone => 'heatingCalibration.zone.'+zone.calibrationEntityId
const idsFor = zone => [zone.entityId,zone.remoteTempEntityId,zone.calibrationEntityId]
const sameDevice = (left,right) => idsFor(left).every((id,index) => id === idsFor(right)[index])

export async function createCalibrationRuntime({ha,file,legacy,now,onChange,getStates}) {
  let memory = new Map(legacy)
  try {
    memory = new Map(JSON.parse(await readFile(file,'utf8')))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  let worker, task, sequence = 0, queue = Promise.resolve(), queued = false, stopped = false
  let config = {zones:[]}, active = false, connected = false, lastSaved = 0, generation = 0, failure
  const errors = new Map()
  const relevant = new Set()

  function evaluate(payload) {
    if (!worker) {
      const current = fork(new URL('./calibration-worker.mjs',import.meta.url),[],{execArgv:[]})
      worker = current
      const failed = error => {
        if (worker !== current) return
        worker = undefined
        task?.reject(error)
      }
      current.on('error',failed)
      current.on('exit',() => failed(new Error('Proces kalibracji zakończył działanie.')))
      current.on('message',message => {
        if (current === worker && task?.id === message.id) task.resolve(message)
      })
    }
    return new Promise((resolve,reject) => {
      const id = ++sequence
      const current = worker
      const timer = setTimeout(() => {
        rejectTask(new Error('Proces kalibracji nie odpowiedział na czas.'))
        current.kill()
      },8000)
      function finish(callback,value) {
        clearTimeout(timer)
        if (task?.id === id) task = undefined
        callback(value)
      }
      function rejectTask(error) {finish(reject,error)}
      task = {id,resolve:message => finish(resolve,message),reject:rejectTask}
      current.send({id,...payload},error => {if (error) rejectTask(error)})
    })
  }

  async function save() {
    await mkdir(dirname(file),{recursive:true})
    await writeFile(file+'.tmp',JSON.stringify([...memory]),{mode:0o600})
    await rename(file+'.tmp',file)
    lastSaved = now()
  }

  async function run() {
    if (!connected || !config.zones.length) return
    const zones = config.zones.filter(zone => zone.enabled !== false)
    const mode = active
    const version = generation
    const state = getStates()
    const ids = new Set(zones.flatMap(idsFor))
    const result = zones.length ? await evaluate({
      settings:config.settings,zones,states:Object.fromEntries([...ids].map(id => [id,state[id]])),
      entries:[...memory],time:now(),active:mode,
    }) : {entries:[...memory],commands:[]}
    if (version !== generation) return
    if (result.error) throw new Error(result.error)
    memory = new Map(result.entries)
    if (result.commands.length || now()-lastSaved >= 60000) await save()
    if (!connected || !active || version !== generation) return
    await Promise.all(result.commands.map(async ({payload:{data}}) => {
      try {
        await ha.request('services/number/set_value',data)
        errors.delete(data.entity_id)
      } catch (error) {
        errors.set(data.entity_id,error.message)
      }
    }))
  }

  function enqueue(action) {
    const next = queue.then(action)
    queue = next.catch(error => {failure = error.message;onChange()})
    return next
  }

  function refresh(entityId) {
    if (stopped || (entityId && !relevant.has(entityId)) || queued) return queue
    queued = true
    return enqueue(async () => {
      queued = false
      await run()
      failure = undefined
      onChange()
    })
  }
  const timer = setInterval(() => {if (connected) void refresh().catch(() => {})},5000)
  timer.unref()

  return {
    refresh,
    connection(value) {
      connected = value
      if (value) void refresh().catch(() => {})
    },
    configure(next,enabled,{reset = false} = {}) {
      active = false
      const version = ++generation
      return enqueue(async () => {
        if (version !== generation) return
        active = enabled
        const retained = new Set(next.zones.filter(zone => config.zones.some(old => sameDevice(old,zone))).map(keyFor))
        if (reset) memory = new Map()
        else if (config.settings) memory = new Map([...memory].filter(([key]) => retained.has(key)))
        config = next
        relevant.clear()
        for (const zone of next.zones) if (zone.enabled !== false) for (const id of idsFor(zone)) relevant.add(id)
        for (const id of errors.keys()) if (!next.zones.some(zone => zone.calibrationEntityId === id && zone.enabled !== false)) errors.delete(id)
        if (!enabled) errors.clear()
        await save()
        await run()
        failure = undefined
        onChange()
      })
    },
    view() {
      return Object.fromEntries(config.zones.map(zone => {
        const entry = memory.get(keyFor(zone))
        const status = zone.enabled === false ? 'disabled' : active ? entry?.status ?? 'waiting' : 'paused'
        return [zone.calibrationEntityId,{...entry,...zone,status}]
      }))
    },
    errors: () => Object.fromEntries(errors),
    failure: () => failure,
    async stop() {
      stopped = true
      connected = false
      clearInterval(timer)
      try {
        await queue
        await save()
      } finally {
        if (worker?.connected) worker.disconnect()
      }
    },
  }
}
