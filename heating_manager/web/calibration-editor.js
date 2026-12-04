import {t, localized, diagnosticText} from './locale.js'
const numbers = ['intervalMinutes','retryIntervalSeconds','maxAttempts','minOffset','maxOffset']
const statuses = localized(() => ({
  paused:t('Proces wstrzymany'),disabled:t('Kalibracja wyłączona'),waiting:t('Oczekiwanie na odczyt'),
  invalid_data:t('Brak poprawnych odczytów'),cooldown:t('Oczekiwanie na kolejną próbę'),
  out_of_range:t('Korekta poza zakresem'),unchanged:t('Korekta zgodna'),command_sent:t('Wysłano korektę'),
  confirmed:t('Korekta potwierdzona'),error:t('Błąd korekty'),
}))

export function setupCalibrationEditor({get,request,update,entities}) {
  const settings = get('calibration-settings')
  const form = get('calibration-device')
  const picker = get('calibration-picker')
  const zonePicker = get('cal-zone')
  let snapshot, loading = false, shown = false
  let selected = ''
  let lastLive

  function message(text = '') {
    get('calibration-message').textContent = text
    get('calibration-message').hidden = !text
  }

  function enable() {
    picker.disabled = !snapshot || loading
    for (const target of [settings,form]) target.querySelector('[type=submit]').disabled = !snapshot || loading
    get('calibration-remove').disabled = !selected || loading
  }

  function fillDevice() {
    const device = snapshot.calibration.zones.find(zone => zone.calibrationEntityId === selected)
    const zoneKey = device?.zoneKey === undefined ? snapshot.zones.find(zone => zone.climate === device?.entityId)?.key : device.zoneKey
    zonePicker.value = zoneKey ?? ''
    if (!zonePicker.value) zonePicker.value = ''
    for (const key of ['name','entityId','remoteTempEntityId','calibrationEntityId']) {
      form.elements.namedItem(key).value = device?.[key] ?? ''
    }
    get('cal-device-enabled').checked = device?.enabled !== false
    entities.paint()
    enable()
  }

  async function load() {
    loading = true
    enable()
    try {
      const [current] = await Promise.all([request('calibration'),entities.refresh(true)])
      snapshot = current
      const {calibration,zones,enabled} = snapshot
      picker.replaceChildren(new Option(t('Nowa głowica'),''),...calibration.zones.map(device =>
        new Option(device.name,device.calibrationEntityId)))
      picker.value = selected
      if (!picker.value) selected = picker.value = ''
      zonePicker.replaceChildren(new Option(t('Bez przypisania'),''),...zones.map(zone => new Option(zone.name,zone.key)))
      get('calibration-enabled').checked = enabled
      for (const key of numbers) settings.elements.namedItem(key).value = calibration.settings[key]
      fillDevice()
      return true
    } catch (error) {
      message(error.message)
      return false
    } finally {
      loading = false
      enable()
    }
  }

  async function save(changes,next = selected) {
    if (!snapshot || loading) return
    loading = true
    enable()
    try {
      const {calibration,revision,enabled} = snapshot
      await update('calibration',{
        revision,enabled,settings:calibration.settings,
        devices:calibration.zones,...changes,
      })
      selected = next
      if (await load()) message(t('Zapisano konfigurację kalibracji.'))
    } catch (error) {
      message(error.message)
    } finally {
      loading = false
      enable()
    }
  }

  picker.addEventListener('change',() => {
    selected = picker.value
    fillDevice()
    message()
  })
  zonePicker.addEventListener('change',() => {
    const zone = snapshot?.zones.find(zone => zone.key === zonePicker.value)
    if (!zone) return
    const name = form.elements.namedItem('name')
    const reference = form.elements.namedItem('remoteTempEntityId')
    if (!name.value) name.value = zone.name
    if (!reference.value && zone.temperatureSensor) reference.value = zone.temperatureSensor
    entities.paint()
  })
  settings.addEventListener('submit',event => {
    event.preventDefault()
    if (!snapshot) return
    const configured = {...snapshot.calibration.settings}
    for (const key of numbers) configured[key] = Number(settings.elements.namedItem(key).value)
    void save({enabled:get('calibration-enabled').checked,settings:configured})
  })
  form.addEventListener('submit',event => {
    event.preventDefault()
    if (!snapshot) return
    const input = Object.fromEntries([...new FormData(form)].map(([key,value]) => [key,value.trim()]))
    const device = {...input,zoneKey:input.zoneKey || null,enabled:get('cal-device-enabled').checked}
    const current = snapshot.calibration.zones
    const devices = selected ? current.map(item => item.calibrationEntityId === selected ? device : item) : [...current,device]
    void save({devices},device.calibrationEntityId)
  })
  get('calibration-remove').addEventListener('click',() => {
    if (!selected || !snapshot) return
    void save({devices:snapshot.calibration.zones.filter(item => item.calibrationEntityId !== selected)},'')
  })

  enable()
  return (visible,state) => {
    if (visible && state && !loading) {
      if (!shown) void load()
      else if (state.connected) void entities.refresh().catch(error => message(error.message))
    }
    shown = visible && !!state
    if (!shown) return
    const lines = Object.values(state.calibration).map(device => {
      const zone = snapshot?.zones.find(zone => zone.key === device.zoneKey)
      const serviceError = state.serviceErrors[device.calibrationEntityId]
      return [zone ? zone.name+' / '+device.name : device.name,statuses()[device.status] ?? device.status,
        diagnosticText(serviceError ?? device.controlError ?? device.reason)].filter(Boolean).join(' · ')
    })
    if (state.calibrationError) lines.unshift(diagnosticText(state.calibrationError))
    const signature = JSON.stringify(lines)
    if (signature !== lastLive) {
      const list = document.createElement('ul')
      for (const text of lines) {
        const row = document.createElement('li')
        row.textContent = text
        list.append(row)
      }
      get('calibration-live').replaceChildren(list)
      lastLive = signature
    }
  }
}
