// Deadlines belong to outputs, so replacing or deleting a heater cannot orphan a running relay.
// Zero means that a stop still needs confirmation from Home Assistant.
const usable = state => typeof state === 'string' && !!state.trim() && !['unknown','unavailable'].includes(state)
const reported = state => Date.parse(state?.last_reported ?? state?.last_updated)
// Some RF bridges keep the button state unknown and only change this attribute.
const triggered = state => Date.parse(state?.attributes?.last_triggered)
const validOutput = id => /^(switch|input_boolean)\.[a-z0-9_]+$/.test(id)

export function validateHeaters(heaters) {
  const outputs = new Set()
  if (!Array.isArray(heaters)) throw new Error('Nieprawidłowa lista grzejników.')
  for (const h of heaters) {
    if (!h || typeof h.name !== 'string' || !h.name.trim() || typeof h.enabled !== 'boolean' ||
        typeof h.output !== 'string' || !validOutput(h.output) || outputs.has(h.output) ||
        !Number.isInteger(h.minutes) || h.minutes < 1 || h.minutes > 1440 ||
        !Array.isArray(h.inputs) || !h.inputs.length ||
        (h.temperature !== undefined && (typeof h.temperature !== 'string' ||
          !/^(sensor|input_number)\.[a-z0-9_]+$/.test(h.temperature) || !Number.isFinite(h.limit)))) {
      throw new Error('Sprawdź nazwę, unikalne wyjście, czas i próg grzejnika.')
    }
    outputs.add(h.output)
  }
  for (const {inputs} of heaters) {
    const seen = new Set()
    for (const input of inputs) {
      if (typeof input?.entity !== 'string' ||
          !/^(binary_sensor|sensor|input_number|number|button|input_button|event|switch|input_boolean)\.[a-z0-9_]+$/.test(input.entity) ||
          outputs.has(input.entity) || seen.has(input.entity) || !['on','both','update','threshold'].includes(input.mode)) {
        throw new Error('Sprawdź wejścia. Nie mogą się powtarzać ani sterować sobą nawzajem.')
      }
      if (input.mode === 'threshold' && (!/^(sensor|input_number|number)\./.test(input.entity) ||
          !Number.isFinite(input.high) || !Number.isFinite(input.low) || input.low >= input.high ||
          !Number.isInteger(input.maxMinutes) || input.maxMinutes < 1 || input.maxMinutes > 1440)) {
        throw new Error('Wybierz czujnik liczbowy, próg startu wyższy od progu zatrzymania i limit od 1 do 1440 minut.')
      }
      seen.add(input.entity)
    }
  }
  return heaters
}

export function createDemand({ha,now,states,connected,heaters,save,enqueue,publish,saved = {}}) {
  const deadlines = new Map(Object.entries(saved).filter(([id,time]) => validOutput(id) && Number.isFinite(time)))
  const errors = new Map(), stamps = new Map(), checking = new Set()
  // Keep the high latch after timeout or early stop. Only a low reading rearms it.
  const latched = new Set(saved.latched ?? [])
  const owners = new Map(saved.owners ?? [])
  const thresholdKey = (h,input) => [h.output,input.entity,input.high,input.low].join(':')
  function duration(h) {
    return h.inputs.find(input => owners.get(h.output) === thresholdKey(h,input))?.maxMinutes ?? h.minutes
  }
  const requested = new Map()
  const triggers = new Map(), diagnostics = new Map()
  // An older poll reply from one input must not undo a later OFF from another one.
  const lastSignal = new Map()
  let wake, stopped = false, generation = 0

  function block(h) {
    if (!h?.enabled) return 'disabled'
    if (!h.temperature) return
    const raw = states()[h.temperature]?.state
    if (!usable(raw) || !Number.isFinite(Number(raw))) return 'missing'
    if (Number(raw) >= h.limit) return 'warm'
  }

  function view() {
    return heaters().map(h => ({...h,minutes:duration(h),blocked:block(h),until:deadlines.get(h.output) || null,
      stopping:deadlines.get(h.output) === 0,actual:states()[h.output]?.state,
      reading:states()[h.temperature]?.state,unit:states()[h.temperature]?.attributes?.unit_of_measurement,
      signals:h.inputs.map(input => ({
        threshold:input.mode === 'threshold' ? {
          high:input.high,low:input.low,minutes:input.maxMinutes,
          waiting:latched.has(thresholdKey(h,input)) && owners.get(h.output) !== thresholdKey(h,input),
          unit:states()[input.entity]?.attributes?.unit_of_measurement,
        } : undefined,
        entity:input.entity,state:states()[input.entity]?.state,trigger:triggers.get(input.entity),
        ...diagnostics.get(h.output)?.get(input.entity),
      })),
      error:errors.get(h.output)}))
  }

  function arm() {
    clearTimeout(wake)
    if (stopped || !connected() || !deadlines.size) return
    const delay = Math.min(...[...deadlines.values()].map(until => until ? Math.max(1,until-now()) : 5000))
    wake = setTimeout(() => enqueue(() => reconcile()),delay)
    wake.unref()
  }

  async function reconcile(force = new Set(),dirty = false) {
    const changes = []
    for (const [id,until] of deadlines) {
      const heater = heaters().find(h => h.output === id)
      if (until && (stopped || until <= now() || block(heater))) {
        deadlines.set(id,0)
        dirty = true
      }
      if (!deadlines.get(id)) owners.delete(id)
      if (!connected()) continue
      const on = !!deadlines.get(id)
      const actual = states()[id]?.state
      if (!on && actual === 'off' && !force.has(id) && !requested.get(id)?.on) {
        deadlines.delete(id)
        requested.delete(id)
        errors.delete(id)
        dirty = true
        continue
      }
      if (on && actual === 'on' && requested.get(id)?.on !== false) {
        requested.delete(id)
        errors.delete(id)
        continue
      }
      const last = requested.get(id)
      if (last?.on === on && now()-last.at < 4500 && !force.has(id)) continue
      changes.push({id,on})
    }
    try {
      // Never let a storage failure prevent a stop, or start without a durable deadline.
      if (dirty || force.size) {
        try { await save() }
        catch (error) {
          for (const {id,on} of changes) if (on) {
            deadlines.delete(id)
            owners.delete(id)
            errors.set(id,error.message)
          }
          console.error(error)
        }
      }
      await Promise.all(changes.map(async ({id,on}) => {
        if (on && (!deadlines.has(id) || stopped || !connected() || block(heaters().find(h => h.output === id)) || deadlines.get(id) <= now())) return
        requested.set(id,{on,at:now()})
        try {
          await ha.request('services/'+id.split('.')[0]+'/turn_'+(on?'on':'off'),{entity_id:id})
          errors.delete(id)
        } catch (error) {
          errors.set(id,error.message)
        }
      }))
    } finally {
      arm()
      publish()
    }
  }

  function signal(id,state,at,pressed = false) {
    if (stopped || !connected()) return
    const affected = new Set()
    let dirty = false
    for (const h of heaters()) {
      const input = h.inputs.find(item => item.entity === id)
      if (!input || at < lastSignal.get(h.output)) continue
      let start = input.mode === 'update' || state === 'on'
      let stop = input.mode === 'both' && state === 'off'
      let valid = usable(state) || (pressed && state === 'unknown' && input.mode === 'update')
      if (input.mode === 'threshold') {
        valid = usable(state) && Number.isFinite(Number(state))
        const key = thresholdKey(h,input)
        const high = latched.has(key)
        if (valid && Number(state) > input.high && !high) {
          latched.add(key)
          dirty = true
          start = true
        } else if (valid && Number(state) < input.low && high) {
          latched.delete(key)
          dirty = true
          stop = owners.get(h.output) === key
        } else if (valid) continue
      }
      // A stream of motion or sensor reports must not stretch a bounded threshold cycle.
      if (start && owners.has(h.output)) continue
      const result = !h.enabled ? 'disabled' : !valid ? 'invalid' : stop ? 'stop'
        : !start ? 'ignored' : block(h) || (deadlines.get(h.output) > now() ? 'restart' : 'start')
      if (result === 'stop') {
        deadlines.set(h.output,0)
      } else if (result === 'start' || result === 'restart') {
        const until = at+(input.maxMinutes && input.mode === 'threshold' ? input.maxMinutes : h.minutes)*60000
        if (until <= now()) continue
        if (input.mode === 'threshold') owners.set(h.output,thresholdKey(h,input))
        deadlines.set(h.output,until)
      }
      if (!diagnostics.has(h.output)) diagnostics.set(h.output,new Map())
      diagnostics.get(h.output).set(id,{at,result})
      if (!['start','stop','restart'].includes(result)) continue
      lastSignal.set(h.output,at)
      affected.add(h.output)
    }
    if (affected.size || dirty) return reconcile(affected,dirty)
    publish()
  }

  function observe(id,next,live) {
    const stamp = reported(next)
    const previous = stamps.get(id)
    const trigger = triggered(next)
    const previousTrigger = triggers.get(id)
    const pressed = Number.isFinite(trigger) && trigger > (previousTrigger ?? 0)
    if (Number.isFinite(trigger) && trigger < previousTrigger) return
    if (Number.isFinite(stamp) && stamp < previous) return
    if (Number.isFinite(stamp)) stamps.set(id,stamp)
    if (pressed) triggers.set(id,trigger)
    // The first REST read of an entity absent from the snapshot is only a baseline.
    if (!live && !Number.isFinite(previous) && previousTrigger === undefined) return
    if (!pressed && !live && !(stamp > previous)) return
    // An unchanged RF timestamp is not a new press, even if unrelated attributes changed.
    if (next?.state === 'unknown' && previousTrigger !== undefined && !pressed) return
    const at = live || !Number.isFinite(stamp) ? now() : Math.min(now(),stamp)
    const epoch = generation
    enqueue(() => epoch === generation && signal(id,next?.state,at,pressed))
  }

  async function control(output,action) {
    const heater = heaters().find(h => h.output === output)
    if (stopped || !heater || !['restart','stop'].includes(action)) {
      throw new Error('Nieprawidłowy grzejnik lub polecenie.')
    }
    const at = now()
    if (action === 'restart') {
      if (!connected()) throw new Error('Brak połączenia z Home Assistant')
      if (block(heater)) throw new Error('Grzejnik jest nieaktywny lub zablokowany przez temperaturę.')
      deadlines.set(output,at + duration(heater) * 60000)
    } else {
      deadlines.set(output,0)
    }
    lastSignal.set(output,at)
    await reconcile(new Set([output]))
  }

  function syncThresholds() {
    const keys = new Set()
    for (const h of heaters()) for (const input of h.inputs) {
      if (input.mode !== 'threshold') continue
      const key = thresholdKey(h,input)
      keys.add(key)
      const raw = states()[input.entity]?.state
      if (!usable(raw)) continue
      // Snapshots establish the baseline, never start a cycle from an old high value.
      if (Number(raw) > input.high) latched.add(key)
      if (Number(raw) < input.low) latched.delete(key)
    }
    for (const key of latched) if (!keys.has(key)) latched.delete(key)
    for (const [output,key] of owners) {
      if (!latched.has(key)) deadlines.set(output,0)
    }
  }

  function baseline() {
    generation++
    stamps.clear()
    triggers.clear()
    diagnostics.clear()
    lastSignal.clear()
    for (const h of heaters()) for (const {entity} of h.inputs) {
      const initial = states()[entity]
      stamps.set(entity,reported(initial))
      const trigger = triggered(initial)
      if (Number.isFinite(trigger)) triggers.set(entity,trigger)
    }
  }

  function event(id,next) {
    if (stopped) return
    if (stamps.has(id)) {
      observe(id,next,true)
    }
    if (deadlines.has(id) || heaters().some(h => h.temperature === id || h.output === id)) {
      const manualOff = next?.state === 'off' && deadlines.get(id) > 0
      if (manualOff) lastSignal.set(id,now())
      const blocked = heaters().filter(h => h.temperature === id && block(h)).map(h => h.output)
      for (const output of blocked) lastSignal.set(output,now())
      enqueue(() => {
        const stop = new Set(blocked.filter(output => deadlines.get(output)))
        if (manualOff) deadlines.set(id,0)
        for (const output of stop) deadlines.set(output,0)
        return reconcile(stop)
      })
    }
  }

  // state_changed omits identical reports. Check only enabled inputs, never the full state list.
  function poll() {
    if (stopped || !connected()) return
    const epoch = generation
    const ids = new Set(heaters().filter(h => h.enabled).flatMap(h => h.inputs.map(i => i.entity)))
    for (const id of ids) {
      if (checking.has(id)) continue
      checking.add(id)
      void Promise.resolve().then(() => ha.request('states/'+id)).then(next => {
        if (epoch !== generation || !connected() || next?.entity_id !== id) return
        observe(id,next,false)
      }).catch(() => {}).finally(() => checking.delete(id))
    }
    if (deadlines.size) enqueue(() => reconcile())
  }

  return {
    view,event,poll,control,
    stored:() => ({...Object.fromEntries(deadlines),latched:[...latched],owners:[...owners]}),
    configure() {baseline(); syncThresholds(); return reconcile()},
    reset() {requested.clear(); baseline(); enqueue(() => {syncThresholds(); return reconcile()})},
    async stop() {stopped = true; clearTimeout(wake); await reconcile()},
  }
}
