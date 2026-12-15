import {createDemand} from './demand.mjs'
import {randomUUID} from 'node:crypto'
import {mkdir,readFile,rename,writeFile} from 'node:fs/promises'
import {dirname} from 'node:path'
import {isDeepStrictEqual} from 'node:util'
import {HeatingSchedule,CONTEXT_KEY,useEntityStates} from './core.mjs'
import {createCalibrationRuntime} from './calibration-runtime.mjs'
import {defaults,fields,modes,parseBackup,validateData} from './configuration.mjs'

const modeId = 'heating_manager.mode'
const overrideHours = {comfort:4, off24:24}
const stateId = 'heating_manager.schedule'
const select = (source, keys) => Object.fromEntries(keys.filter(key => Object.hasOwn(source,key)).map(key => [key,source[key]]))

export async function createRuntime({ha,file,now = Date.now}) {
  let savedDemand
  let config = structuredClone(defaults), context = new Map(), legacyCalibration = [], storedHeating, modeHistory = [], zoneOverrides = {}
  try {
    const saved = JSON.parse(await readFile(file,'utf8'))
    config = parseBackup(saved.config)
    savedDemand = saved.demand
    context = new Map(saved.context)
    legacyCalibration = saved.calibration ?? []
    storedHeating = saved.heating
    modeHistory = saved.modeHistory ?? []
    zoneOverrides = saved.zoneOverrides ?? {}
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
  let heating = storedHeating, diagnostics, revision = randomUUID()
  let connected = false, error, timeZone, unit, states = Object.create(null), initial = true
  let queue = Promise.resolve(), lastSavedAt = 0, flushPending = false
  const listeners = new Set()
  const relevant = new Set()
  const writeErrors = new Map()
  const serialize = task => {
    const result = queue.then(task)
    queue = result.catch(() => {})
    return result
  }

  const demand = createDemand({
    ha,now,save,publish,saved:savedDemand,states:() => states,connected:() => connected,
    heaters:() => config.heaters,enqueue:task => { void serialize(task).catch(console.error) },
  })

  function index() {
    relevant.clear()
    if (config.outdoorTemperature) relevant.add(config.outdoorTemperature)
    for (const zone of config.zones) {
      relevant.add(zone.climate)
      if (zone.temperatureSensor) relevant.add(zone.temperatureSensor)
      if (zone.valveSensor) relevant.add(zone.valveSensor.entity)
    }
  }
  index()

  async function save(next = config) {
    await mkdir(dirname(file),{recursive:true})
    const temporary = file + '.tmp'
    await writeFile(temporary,JSON.stringify({config:next,demand:demand.stored(),context:[...context],heating:storedHeating,modeHistory,zoneOverrides}),{mode:0o600})
    await rename(temporary,file)
    lastSavedAt = now()
  }

  function activeOverrides(at = now()) {
    return Object.fromEntries(config.zones.flatMap(zone => {
      const override = zoneOverrides[zone.key]
      return override?.climate === zone.climate && (override.until === null || override.until > at)
        ? [[zone.key,override]] : []
    }))
  }

  function view() {
    const entities = Object.fromEntries([...relevant].filter(id => states[id]).map(id => [id,states[id]]))
    return {
      heaters:config.heaters,heaterStatus:demand.view(),connected,error,timeZone,unit,revision,widgetsAdminOnly:config.widgetsAdminOnly,mode:config.mode,modeHistory,zoneOverrides:activeOverrides(),automation:config.automation,
      ...select(config,fields),scheduleTemplates:config.scheduleTemplates,heating,
      widgetZones:config.zones.map(({key,name,climate,temperatureSensor})=>({key,name,climate,temperatureSensor})),
      diagnostics, calibration:calibration.view(),calibrationError:calibration.failure(),
      serviceErrors:{...Object.fromEntries(writeErrors),...calibration.errors()},entities,hasMigration:!!config.migration,zoneCount:config.zones.length,
    }
  }

  function publish() {
    const state = view()
    for (const listener of listeners) listener(state)
    return state
  }

  async function evaluate() {
    const at = now()
    const active = activeOverrides(at)
    const expired = Object.keys(active).length !== Object.keys(zoneOverrides).length
    if (expired) zoneOverrides = active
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
      zoneModes:Object.fromEntries(Object.entries(active).map(([key,override]) => [key,override.mode])),
      entitiesIndex:Object.fromEntries([...relevant].map(id => [id,true])),
    }, () => at, scheduleContext, timeZone).evaluate(initial)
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
    if (expired || commands.length || (connected && now()-lastSavedAt >= 60000)) await save()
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

  function scheduleEvaluation() {
    if (flushPending) return
    flushPending = true
    void serialize(async () => {
      flushPending = false
      await evaluate()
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

  const calibration = await createCalibrationRuntime({
    ha,file:file+'.calibration',legacy:legacyCalibration,now,onChange:publish,getStates:() => states,
  })
  await calibration.configure(config.calibration,config.automation.calibration)
  await evaluate()
  const disconnect = ha.connect({
    snapshot(snapshot,zone,haConfig) {
      states = Object.assign(Object.create(null),Object.fromEntries(snapshot.map(state => [state.entity_id,state])))
      timeZone = zone
      unit = haConfig?.unit_system?.temperature
      connected = true
      error = undefined
      demand.reset()
      scheduleEvaluation()
      calibration.connection(true)
    },
    event(event) {
      const data = event.data
      if (event.event_type !== 'state_changed' || !data?.entity_id) return
      const id = data.entity_id
      const next = data.new_state
      if (next && states[id]?.last_updated > next.last_updated) return
      if (next) states[id] = next
      else delete states[id]
      demand.event(id,next)
      if (relevant.has(id)) scheduleEvaluation()
      void calibration.refresh(id).catch(() => {})
    },
    connection(status,message) {
      connected = status
      error = message
      if (!connected) states = Object.create(null)
      calibration.connection(status)
      publish()
    },
  })
  const timer = setInterval(() => {
    demand.poll()
    if (connected || Object.values(zoneOverrides).some(override => override.until !== null && override.until <= now())) scheduleEvaluation()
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
    entityCatalog: () => Object.values(states).filter(({entity_id}) =>
      /^(climate|sensor|number|input_number|binary_sensor|button|input_button|event|switch|input_boolean)\./.test(entity_id)).map(({entity_id,attributes}) => ({
        id:entity_id,name:attributes?.friendly_name ?? entity_id,
        unit:attributes?.unit_of_measurement,deviceClass:attributes?.device_class,state:states[entity_id]?.state,
        currentTemperature:attributes?.current_temperature,setpoint:attributes?.temperature,
        temperatureUnit:attributes?.temperature_unit ?? unit,
      })),
    async createHelper({name,kind,value} = {}) {
      const title = typeof name === 'string' ? name.trim() : ''
      const limits = kind === 'temperature' ? {min:-60,max:100,step:0.1,unit_of_measurement:'°C',icon:'mdi:thermometer'}
        : kind === 'percentage' ? {min:0,max:100,step:1,unit_of_measurement:'%',icon:'mdi:percent'} : null
      if (!connected) throw new Error('Najpierw połącz aplikację z Home Assistant.')
      if (!title || title.length > 100 || !limits || !Number.isFinite(value) || value < limits.min || value > limits.max) {
        throw new Error('Sprawdź nazwę i wartość początkową pomocnika.')
      }
      const existing = new Set(Object.keys(states))
      const created = await ha.call('input_number/create',{name:title,mode:'box',initial:value,...limits})
      const snapshot = await ha.call('get_states')
      const matches = snapshot.filter(entry => entry.entity_id?.startsWith('input_number.') &&
        !existing.has(entry.entity_id) && entry.attributes?.friendly_name === title)
      const suggestedId = 'input_number.'+created?.id
      const helper = matches.find(entry => entry.entity_id === suggestedId) ?? (matches.length === 1 ? matches[0] : null)
      if (!helper) throw new Error('Home Assistant utworzył pomocnika. Wybierz jego encję z listy przed zapisem strefy.')
      states[helper.entity_id] ??= helper
      return {id:helper.entity_id,name:title,unit:limits.unit_of_measurement,state:helper.state}
    },
    historyEntities: () => [...relevant],
    mutate(operation,body) {
      let calibrationUpdate
      return serialize(async () => {
        checkRevision(body?.revision)
        if (operation === 'heater-timer') {
          await demand.control(body.output,body.action)
          return view()
        }
        let next = config
        if (operation === 'zone-override') {
          const zone = config.zones.find(zone => zone.key === body.zone)
          if (!zone || !['comfort','off24','off','clear'].includes(body.action)) {
            throw new Error('Nieprawidłowa strefa lub tryb lokalny.')
          }
          if (body.action === 'comfort' && config.mode === 'off') {
            throw new Error('Włącz globalny tryb ogrzewania przed wymuszeniem komfortu.')
          }
          const priorOverrides = zoneOverrides
          zoneOverrides = {...zoneOverrides}
          if (body.action === 'clear') delete zoneOverrides[zone.key]
          else zoneOverrides[zone.key] = {
            climate:zone.climate,
            mode:body.action === 'comfort' ? 'cozy' : 'off',
            until:body.action === 'off' ? null : now() + overrideHours[body.action] * 3600000,
          }
          try {
            await save()
          } catch (failure) {
            zoneOverrides = priorOverrides
            throw failure
          }
          revision = randomUUID()
          return evaluate()
        }
        if (operation === 'mode') {
          if (!modes.includes(body.mode)) throw new Error('Nieznany tryb ogrzewania.')
          next = {...config,mode:body.mode}
        } else if (operation === 'data') {
          next = {...config,...validateData(body.data)}
        } else if (operation === 'heaters') {
          if (!Array.isArray(body.heaters)) throw new Error('Nieprawidłowa lista grzejników.')
          next = parseBackup({...config,heaters:body.heaters})
        } else if (operation === 'configuration') {
          if (!Array.isArray(body.zones)) throw new Error('Brak konfiguracji stref.')
          next = parseBackup({...config,zones:body.zones,outdoorTemperature:body.outdoorTemperature || undefined})
        } else if (operation === 'calibration') {
          if (!Array.isArray(body.devices) || typeof body.enabled !== 'boolean') throw new Error('Brak konfiguracji kalibracji.')
          next = parseBackup({...config,automation:{...config.automation,calibration:body.enabled},
            calibration:{settings:body.settings,zones:body.devices}})
        } else if (operation === 'widget-access') {
          if (typeof body.adminOnly !== 'boolean') throw new Error('Invalid dashboard access setting.')
          next = {...config,widgetsAdminOnly:body.adminOnly}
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
        const prior = {context,storedHeating,initial,modeHistory}
        if (operation === 'import') {
          context = new Map()
          storedHeating = undefined
        }
        if (operation === 'configuration') {
          const priorContext = context.get(CONTEXT_KEY)
          const retained = new Set(next.zones.filter(zone => config.zones.some(old =>
            old.key === zone.key && old.climate === zone.climate)).map(zone => zone.key))
          if (priorContext) {
            context = new Map(context)
            context.set(CONTEXT_KEY,{
              ...priorContext,
              lastCommands:Object.fromEntries(Object.entries(priorContext.lastCommands).filter(([key]) => retained.has(key))),
              powerCommands:Object.fromEntries(Object.entries(priorContext.powerCommands ?? {}).filter(([key]) => retained.has(key))),
              deferredZones:priorContext.deferredZones?.filter(key => retained.has(key)),
              startupPendingZones:priorContext.startupPendingZones?.filter(key => retained.has(key)),
            })
          }
          if (storedHeating) storedHeating = {...storedHeating,zones:Object.fromEntries(
            Object.entries(storedHeating.zones ?? {}).filter(([key]) => retained.has(key)),
          )}
        }
        if (operation === 'migrate') storedHeating = states[config.migration.scheduleEntity].attributes.heating
        if (next.automation.schedule && !config.automation.schedule) initial = true
        recordMode(next.mode)
        try {
          await save(next)
        } catch (failure) {
          ;({context,storedHeating,initial,modeHistory} = prior)
          throw failure
        }
        const reset = operation === 'import'
        const scheduleChanged = operation !== 'calibration'
        if (reset || !isDeepStrictEqual(config.calibration,next.calibration) ||
          config.automation.calibration !== next.automation.calibration) {
          calibrationUpdate = calibration.configure(next.calibration,next.automation.calibration,{reset}).catch(() => {})
        }
        config = next
        if (operation === 'import' || operation === 'configuration') {
          index()
          writeErrors.clear()
        }
        revision = randomUUID()
        if (reset || operation === 'heaters') await demand.configure()
        if (operation === 'heaters') return publish()
        return scheduleChanged ? evaluate() : publish()
      }).then(async () => {
        await calibrationUpdate
        return view()
      })
    },
    async stop() {
      clearInterval(timer)
      await serialize(demand.stop)
      disconnect()
      calibration.connection(false)
      await queue
      await calibration.stop()
      await save()
    },
  }
}
