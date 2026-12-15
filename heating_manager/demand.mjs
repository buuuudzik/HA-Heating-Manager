// Deadlines belong to outputs, so replacing or deleting a heater cannot orphan a running relay.
// Zero means that a stop still needs confirmation from Home Assistant.
const usable = state => typeof state === 'string' && !!state.trim() && !['unknown','unavailable'].includes(state)
const reported = state => Date.parse(state?.last_reported ?? state?.last_updated)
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
          !/^(binary_sensor|sensor|button|input_button|event|switch|input_boolean)\.[a-z0-9_]+$/.test(input.entity) ||
          outputs.has(input.entity) || seen.has(input.entity) || !['on','both','update'].includes(input.mode)) {
        throw new Error('Sprawdź wejścia. Nie mogą się powtarzać ani sterować sobą nawzajem.')
      }
      seen.add(input.entity)
    }
  }
  return heaters
}

export function createDemand({ha,now,states,connected,heaters,save,enqueue,publish,saved = {}}) {
  const deadlines = new Map(Object.entries(saved).filter(([id,time]) => validOutput(id) && Number.isFinite(time)))
  const errors = new Map(), stamps = new Map(), checking = new Set()
  const requested = new Map()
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
    return heaters().map(h => ({...h,blocked:block(h),until:deadlines.get(h.output) || null,
      stopping:deadlines.get(h.output) === 0,actual:states()[h.output]?.state,
      reading:states()[h.temperature]?.state,unit:states()[h.temperature]?.attributes?.unit_of_measurement,
      error:errors.get(h.output)}))
  }

  function arm() {
    clearTimeout(wake)
    if (stopped || !connected() || !deadlines.size) return
    const delay = Math.min(...[...deadlines.values()].map(until => until ? Math.max(1,until-now()) : 5000))
    wake = setTimeout(() => enqueue(() => reconcile()),delay)
    wake.unref()
  }

  async function reconcile(force = new Set()) {
    const changes = []
    let dirty = false
    for (const [id,until] of deadlines) {
      const heater = heaters().find(h => h.output === id)
      if (until && (stopped || until <= now() || block(heater))) {
        deadlines.set(id,0)
        dirty = true
      }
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

  function signal(id,state,at) {
    if (stopped || !connected() || !usable(state)) return
    const affected = new Set()
    for (const h of heaters()) {
      const input = h.inputs.find(item => item.entity === id)
      if (!input || !h.enabled || at < lastSignal.get(h.output)) continue
      if (input.mode === 'both' && state === 'off') {
        deadlines.set(h.output,0)
      } else if ((input.mode === 'update' || state === 'on') && !block(h) && at+h.minutes*60000 > now()) {
        deadlines.set(h.output,at+h.minutes*60000)
      } else continue
      lastSignal.set(h.output,at)
      affected.add(h.output)
    }
    if (affected.size) return reconcile(affected)
  }

  function baseline() {
    generation++
    stamps.clear()
    lastSignal.clear()
    for (const h of heaters()) for (const {entity} of h.inputs) {
      stamps.set(entity,Math.max(now(),reported(states()[entity]) || 0))
    }
  }

  function event(id,next) {
    if (stopped) return
    if (stamps.has(id)) {
      const stamp = reported(next)
      if (Number.isFinite(stamp) && stamp < stamps.get(id)) return
      if (Number.isFinite(stamp)) stamps.set(id,stamp)
      const at = now(), epoch = generation
      enqueue(() => epoch === generation && signal(id,next?.state,at))
    } else if (deadlines.has(id) || heaters().some(h => h.temperature === id || h.output === id)) {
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
        const stamp = reported(next)
        if (!(stamp > stamps.get(id))) return
        stamps.set(id,stamp)
        enqueue(() => epoch === generation && signal(id,next.state,Math.min(now(),stamp)))
      }).catch(() => {}).finally(() => checking.delete(id))
    }
    if (deadlines.size) enqueue(() => reconcile())
  }

  return {
    view,event,poll,stored:() => Object.fromEntries(deadlines),
    configure() {baseline(); return reconcile()},
    reset() {requested.clear(); baseline(); enqueue(() => reconcile())},
    async stop() {stopped = true; clearTimeout(wake); await reconcile()},
  }
}
