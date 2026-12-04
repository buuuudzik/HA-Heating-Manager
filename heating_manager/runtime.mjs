import {randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {HeatingSchedule,HeatingCalibration,CONTEXT_KEY,useEntityStates} from './core.mjs'
import {defaults,fields,modes,parseBackup,validateData} from './configuration.mjs'

const modeId = 'heating_manager.mode'
const stateId = 'heating_manager.schedule'
const tick = {topic:'schedule_event'}
const select = (source, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(source,key)).map(key => [key,source[key]]))

export async function createRuntime({ha,file,now = Date.now}) {
  let config = structuredClone(defaults), context = new Map(), calibration = new Map(), storedHeating, modeHistory = []
  try {
    const saved = JSON.parse(await readFile(file,'utf8'))
    config = parseBackup(saved.config)
    context = new Map(saved.context)
    calibration = new Map(saved.calibration)
    storedHeating = saved.heating
    modeHistory = saved.modeHistory ?? []
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  let heating = storedHeating, diagnostics, revision = randomUUID()
  let connected = false, error, timeZone, unit, states = Object.create(null), initial = true
  let queue = Promise.resolve(), lastSavedAt = 0, pendingTick = false
  let pendingChanges = new Set(), flushPending = false
  const listeners = new Set()
  const relevant = new Set()
  const writeErrors = new Map()
  const serialize = task => {
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }

  function index() {
    relevant.clear()
    if (config.outdoorTemperature) relevant.add(config.outdoorTemperature)
    for (const zone of config.zones) {
      relevant.add(zone.climate)
      if (zone.temperatureSensor) relevant.add(zone.temperatureSensor)
      if (zone.valveSensor) relevant.add(zone.valveSensor.entity)
    }
    for (const zone of config.calibration.zones)
      for (const id of [zone.entityId,zone.remoteTempEntityId,zone.calibrationEntityId]) relevant.add(id)
  }
  index()

  async function save(next = config) {
    await mkdir(dirname(file),{recursive:true})
    const temporary = file + '.tmp'
    await writeFile(temporary,JSON.stringify({config:next,context:[...context],calibration:[...calibration],heating:storedHeating,modeHistory}),{mode:0o600})
    await rename(temporary,file)
    lastSavedAt = now()
  }

  function view() {
    const entities = Object.fromEntries([...relevant].filter(id => states[id]).map(id => [id,states[id]]))
    return {
      connected,error,timeZone,unit,revision,mode:config.mode,modeHistory,automation:config.automation,
      ...select(config,fields),scheduleTemplates:config.scheduleTemplates,heating,
      diagnostics, calibration:Object.fromEntries(config.calibration.zones.flatMap(zone => {
        const result = calibration.get('heatingCalibration.zone.'+zone.calibrationEntityId)
        return result ? [[zone.calibrationEntityId,result]] : []
      })),
      serviceErrors:Object.fromEntries(writeErrors),entities,hasMigration:!!config.migration,zoneCount:config.zones.length,
    }
  }

  function publish() {
    const state = view()
    for (const listener of listeners) listener(state)
    return state
  }

  async function evaluate(changedIds = null) {
    if (!modeHistory.length) recordMode(config.mode)
    const before = select(config,fields)
    useEntityStates({
      ...states,
      [modeId]:{state:config.mode},
      [stateId]:{state:'on',attributes:{...before,heating:storedHeating,scheduleTemplates:config.scheduleTemplates}},
    })
    const scheduleContext = config.automation.schedule && connected ? context : new Map(context)
    const result = new HeatingSchedule({
      entities:{mode:modeId,state:stateId,outdoorTemperature:config.outdoorTemperature},
      zones:config.zones,scheduleTemplates:config.scheduleTemplates,
      entitiesIndex:Object.fromEntries([...relevant].map(id => [id,true])),
    }, now, scheduleContext, timeZone).evaluate(initial)
    diagnostics = scheduleContext.get(CONTEXT_KEY)?.summary
    const attributes = result.stateUpdate?.payload.data.attributes
    heating = attributes?.heating ?? storedHeating
    if (connected && config.automation.schedule) {
      storedHeating = heating
      initial = false
    }
    if (attributes) {
      const completed = select(attributes,fields)
      if (!isDeepStrictEqual(before,completed)) {
        const next = {...config,...completed}
        await save(next)
        config = next
        revision = randomUUID()
      }
    }
    const commands = connected && config.automation.schedule ? [...result.commands] : []
    if (connected) {
      const active = config.automation.calibration
      const previous = active ? calibration : new Map(calibration)
      const core = new HeatingCalibration(config.calibration,now,previous)
      const changes = changedIds
        ? [...changedIds].flatMap(entity_id => core.onEvent({topic:'state_changed_event',payload:{entity_id}}))
        : core.onEvent(tick)
      if (active) commands.push(...changes)
      else {
        for (const [key,newState] of previous) {
          const oldState = calibration.get(key)
          const commandFields = ['lastSentAt','lastSentOffset','pendingAttempts','controlStatus','controlError']
          const observation = {...newState,status:'paused'}
          for (const field of commandFields) observation[field] = oldState?.[field]
          calibration.set(key,observation)
        }
      }
      if (!active && changedIds === null) {
        for (const key of writeErrors.keys()) if (key.startsWith('number.')) writeErrors.delete(key)
      }
    }
    if (commands.length || (connected && now()-lastSavedAt >= 60000)) await save()
    await Promise.all(commands.map(async ({payload:{action,data}}) => {
      const [domain,service] = action.split('.')
      try {
        await ha.request('services/'+domain+'/'+service,data)
        writeErrors.delete(data.entity_id)
      } catch (failure) {
        writeErrors.set(data.entity_id,failure.message)
      }
    }))
    return publish()
  }

  function scheduleEvaluation(id) {
    if (id) pendingChanges.add(id)
    else pendingTick = true
    if (flushPending) return
    flushPending = true
    void serialize(async () => {
      flushPending = false
      const ids = pendingTick ? null : pendingChanges
      pendingChanges = new Set()
      pendingTick = false
      await evaluate(ids)
    }).catch(console.error)
  }

  function recordMode(mode) {
    if (modeHistory.at(-1)?.mode === mode) return
    const time = now()
    const cutoff = time - 35*86400000
    const retained = modeHistory.findLastIndex(entry => entry.time <= cutoff)
    modeHistory = [...modeHistory.slice(Math.max(0,retained)),{time,mode}]
  }

  function checkRevision(expected) {
    if (expected !== revision) throw new Error('Dane ogrzewania zmieniły się podczas edycji. Odśwież widok i spróbuj ponownie.')
  }

  await evaluate()
  const disconnect = ha.connect({
    snapshot(snapshot,zone,haConfig) {
      states = Object.assign(Object.create(null),Object.fromEntries(snapshot.map(state => [state.entity_id,state])))
      timeZone = zone
      unit = haConfig?.unit_system?.temperature
      connected = true
      error = undefined
      scheduleEvaluation()
    },
    event(event) {
      const data = event.data
      if (event.event_type !== 'state_changed' || !data?.entity_id) return
      const id = data.entity_id
      const next = data.new_state
      if (next && states[id]?.last_updated > next.last_updated) return
      if (next) states[id] = next
      else delete states[id]
      if (relevant.has(id)) scheduleEvaluation(id)
    },
    connection(status,message) {
      connected = status
      error = message
      if (!connected) states = Object.create(null)
      publish()
    },
  })
  const timer = setInterval(() => {
    if (connected) scheduleEvaluation()
  }, 5000)
  timer.unref()

  return {
    view,
    subscribe(listener) {
      listeners.add(listener)
      listener(view())
      return () => listeners.delete(listener)
    },
    backup: () => structuredClone(config),
    historyEntities: () => [...relevant],
    mutate(operation,body) {
      return serialize(async () => {
        checkRevision(body?.revision)
        let next = config
        if (operation === 'mode') {
          if (!modes.includes(body.mode)) throw new Error('Nieznany tryb ogrzewania.')
          next = {...config,mode:body.mode}
        } else if (operation === 'data') {
          next = {...config,...validateData(body.data)}
        } else if (operation === 'automation') {
          next = parseBackup({...config,automation:body.automation})
        } else if (operation === 'import') {
          if (config.automation.schedule || config.automation.calibration) {
            throw new Error('Wyłącz obie automatyki przed importem konfiguracji.')
          }
          next = {...parseBackup(body.config),automation:{schedule:false,calibration:false}}
        } else if (operation === 'migrate') {
          if (!config.migration || !connected || config.automation.schedule || config.automation.calibration) {
            throw new Error('Migracja wymaga połączenia z HA, encji źródłowych i wyłączonej automatyki.')
          }
          const helper = states[config.migration.scheduleEntity]
          const mode = states[config.migration.modeEntity]?.state
          if (!['on','off'].includes(helper?.state) || !modes.includes(mode) || !helper.attributes?.schedule) {
            throw new Error('Nie można odczytać harmonogramu lub trybu z encji źródłowych.')
          }
          next = {...config,...validateData(helper.attributes),mode}
        } else throw new Error('Nieznana operacja.')
        const prior = {context,calibration,storedHeating,initial,modeHistory}
        if (operation === 'import') {
          context = new Map()
          calibration = new Map()
          storedHeating = undefined
        }
        if (operation === 'migrate') storedHeating = states[config.migration.scheduleEntity].attributes.heating
        if (next.automation.schedule && !config.automation.schedule) initial = true
        recordMode(next.mode)
        try {
          await save(next)
        } catch (failure) {
          ;({context,calibration,storedHeating,initial,modeHistory} = prior)
          throw failure
        }
        config = next
        if (operation === 'import') {
          index()
          writeErrors.clear()
        }
        revision = randomUUID()
        return evaluate()
      })
    },
    async stop() {
      disconnect()
      clearInterval(timer)
      await queue
      await save()
    },
  }
}
