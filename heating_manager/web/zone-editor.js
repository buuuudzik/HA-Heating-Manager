const slug = name => name.toLowerCase().replace(/ł/g,'l').normalize('NFD')
  .replace(/\p{Diacritic}/gu,'').replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'') || 'strefa'

export function setupZoneEditor({get,request,update}) {
  const zoneForm = get('zone-form')
  const outdoorForm = get('outdoor-form')
  const picker = get('zone-picker')
  const dialog = get('helper-dialog')
  const helperForm = get('helper-form')
  let config, revision, selected = '', connected = false, loading = false, shown = false
  let helperTarget, helperKind, catalog = []

  function message(id,text = '') {
    get(id).textContent = text
    get(id).hidden = !text
  }

  function enable() {
    for (const form of [outdoorForm,zoneForm]) {
      form.querySelector('button[type="submit"]').disabled = !config || loading
      for (const button of form.querySelectorAll('[data-helper]')) button.disabled = !connected || loading
    }
    picker.disabled = !config || loading
  }

  function list(id,filter,score = () => 0) {
    const choices = catalog.filter(filter).sort((a,b) => score(b)-score(a) || a.name.localeCompare(b.name,'pl'))
    const options = choices.map(entity => {
      const option = document.createElement('option')
      option.value = entity.id
      option.label = entity.unit ? entity.name+' · '+entity.unit : entity.name
      return option
    })
    get(id).replaceChildren(...options)
  }

  const readings = ({id}) => /^(sensor|input_number)\./.test(id)
  function showCatalog() {
    list('climate-entities',({id}) => id.startsWith('climate.'))
    list('temperature-entities',readings,({id,unit,deviceClass}) =>
      Number(deviceClass === 'temperature' || ['°C','°F'].includes(unit) || /temp/i.test(id)))
    list('valve-entities',readings,({id,unit}) => Number(unit === '%' || /valve|position|demand/.test(id)))
    list('calibration-entities',({id}) => id.startsWith('number.'),({id}) => Number(/calibr|offset/.test(id)))
  }

  function fillZone() {
    const zone = config.zones.find(zone => zone.key === selected)
    const calibration = config.calibration.zones.find(item => item.entityId === zone?.climate)
    get('zone-name').value = zone?.name ?? ''
    get('zone-climate').value = zone?.climate ?? ''
    get('zone-temperature').value = zone?.temperatureSensor ?? ''
    get('zone-valve').value = zone?.valveSensor?.entity ?? ''
    get('zone-valve-kind').value = zone?.valveSensor?.kind ?? 'position'
    get('zone-calibration').value = calibration?.calibrationEntityId ?? ''
    get('zone-reference').value = calibration?.remoteTempEntityId === zone?.temperatureSensor
      ? '' : calibration?.remoteTempEntityId ?? ''
  }

  async function load(preserveZone = false) {
    loading = true
    enable()
    try {
      const [snapshot,entities] = await Promise.all([request('configuration'),request('entities')])
      ;({config,revision} = snapshot)
      catalog = entities
      showCatalog()
      get('outdoor-entity').value = config.outdoorTemperature ?? ''
      picker.replaceChildren(new Option('Nowa strefa',''),...config.zones.map(zone => new Option(zone.name,zone.key)))
      if (!config.zones.some(zone => zone.key === selected)) selected = ''
      picker.value = selected
      if (!preserveZone) fillZone()
    } catch (error) {
      message('zone-message',error.message)
    } finally {
      loading = false
      enable()
    }
  }

  picker.addEventListener('change',() => {
    selected = picker.value
    fillZone()
    message('zone-message')
  })

  async function save(changes,key = selected) {
    if (!config || loading) return
    loading = true
    enable()
    message('zone-message')
    try {
      await update('configuration',{
        revision,zones:config.zones,calibrationZones:config.calibration.zones,
        outdoorTemperature:config.outdoorTemperature,...changes,
      })
      selected = key
      await load(!changes.zones)
      message('zone-message','Zapisano konfigurację.')
    } catch (error) {
      message('zone-message',error.message)
    } finally {
      loading = false
      enable()
    }
  }

  get('reload-zone-config').addEventListener('click',() => {
    if (loading) return
    message('zone-message')
    void load()
  })
  outdoorForm.addEventListener('submit',event => {
    event.preventDefault()
    void save({outdoorTemperature:get('outdoor-entity').value.trim()})
  })
  zoneForm.addEventListener('submit',event => {
    event.preventDefault()
    if (!config || loading) return
    const values = Object.fromEntries([...new FormData(zoneForm)].map(([key,value]) => [key,value.trim()]))
    const old = config.zones.find(zone => zone.key === selected)
    const name = values.name
    if (!name) return message('zone-message','Podaj nazwę strefy.')
    const used = new Set([...config.zones.map(zone => zone.key),...Object.keys(config.schedule ?? {})])
    const base = slug(name)
    let key = old?.key ?? base
    if (!old) for (let suffix = 2; used.has(key) || Object.hasOwn(Object.prototype,key); suffix++) key = base+'_'+suffix
    const temperatureSensor = values.temperature || undefined
    const zone = {
      key,name,climate:values.climate,temperatureSensor,
      valveSensor:values.valve ? {entity:values.valve,kind:values.valveKind} : undefined,
      settings:old?.settings ?? {vacationTemperature:12,cozyMinimumTemperature:20,cozyBoost:2},
    }
    const zones = old ? config.zones.map(item => item.key === key ? zone : item) : [...config.zones,zone]
    const calibrationZones = config.calibration.zones.filter(item => item.entityId !== (old?.climate ?? zone.climate))
    if (values.calibration) {
      const remoteTempEntityId = values.reference || temperatureSensor
      if (!remoteTempEntityId) return message('zone-message','Do kalibracji wskaż temperaturę odniesienia lub temperaturę pomieszczenia.')
      calibrationZones.push({name,entityId:zone.climate,remoteTempEntityId,calibrationEntityId:values.calibration})
    }
    void save({zones,calibrationZones},key)
  })

  for (const button of document.querySelectorAll('[data-helper]')) {
    button.addEventListener('click',() => {
      helperTarget = get(button.dataset.target)
      helperKind = button.dataset.helper
      const percentage = helperKind === 'percentage'
      const outdoor = helperTarget.id === 'outdoor-entity'
      const prefix = outdoor ? 'Na zewnątrz' : get('zone-name').value.trim() || 'Ogrzewanie'
      get('helper-name').value = prefix+(percentage ? ' – odczyt zaworu' : ' – temperatura')
      const initial = get('helper-value')
      initial.value = percentage ? 0 : outdoor ? 10 : 20
      initial.min = percentage ? 0 : -60
      initial.max = 100
      initial.step = percentage ? 1 : 0.1
      get('helper-value-help').textContent = percentage
        ? 'Początkowy odczyt zaworu od 0 do 100%, w pełnych punktach procentowych.'
        : 'Początkowa temperatura od −60 do 100 °C. Możesz podać wartość z dokładnością do 0,1 °C.'
      message('helper-message')
      dialog.showModal()
    })
  }
  get('helper-cancel').addEventListener('click',() => dialog.close())
  helperForm.addEventListener('submit',async event => {
    event.preventDefault()
    const submit = helperForm.querySelector('button[type="submit"]')
    if (submit.disabled) return
    submit.disabled = true
    get('helper-cancel').disabled = true
    const lockDialog = event => event.preventDefault()
    dialog.addEventListener('cancel',lockDialog)
    message('helper-message')
    try {
      const values = new FormData(helperForm)
      const created = await request('helper',{kind:helperKind,name:values.get('name'),value:Number(values.get('value'))})
      catalog = [...catalog.filter(entity => entity.id !== created.id),created]
      showCatalog()
      helperTarget.value = created.id
      message('zone-message','Utworzono pomocnik '+created.id+'. Zapisz formularz, aby użyć go w aplikacji.')
      dialog.close()
    } catch (error) {
      message('helper-message',error.message)
    } finally {
      submit.disabled = false
      get('helper-cancel').disabled = false
      dialog.removeEventListener('cancel',lockDialog)
    }
  })
  enable()
  return (visible,state) => {
    const wasConnected = connected
    connected = !!state?.connected
    if (visible && state && !loading) {
      if (!shown) void load()
      else if (connected && !wasConnected) {
        void request('entities').then(entities => {catalog = entities;showCatalog()})
          .catch(error => message('zone-message',error.message))
      }
    }
    shown = visible && !!state
    enable()
  }
}
