import {setupDemand} from './demand.js'
import {t, language, localized, panelLanguage, preference, setPreference, useLanguage, staticTranslations} from './locale.js'
import {updateView, setCardLanguage} from './heating-manager.js'
import {setupWidgets} from './widget-setup.js'
import {entityFields} from './entity-fields.js'
import {setupCalibrationEditor} from './calibration-editor.js'
import {setupZoneEditor} from './zone-editor.js'

void fetch('./api/version').then(async response => {
  if (!response.ok) return
  const {version} = await response.json()
  if (typeof version !== 'string' || !version) return
  for (const field of document.querySelectorAll('[data-app-version]')) field.textContent = version
}).catch(() => {})

customElements.define('ha-card',class extends HTMLElement {
  constructor() {
    super()
    const shadow = this.attachShadow({mode:'open'})
    const style = document.createElement('style')
    style.textContent = ':host{display:block;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:16px;box-shadow:0 8px 26px var(--shadow)}'
    shadow.append(style,document.createElement('slot'))
  }
})

const tags = {
  schedule:'heating-manager-heating-schedule-view',
  history:'heating-manager-temperature-history-view',
  diagnostics:'heating-manager-diagnostics-view',
}
const titles = localized(() => ({
  demand:t('Grzejniki na żądanie'),schedule:t('Sterowanie ogrzewaniem'),history:t('Historia temperatur'),calibration:t('Kalibracja głowic'),
  diagnostics:t('Diagnostyka ogrzewania'),widgets:t('Widżety Home Assistant'),settings:t('Ustawienia ogrzewania'),guide:t('Przewodnik'),
}))
const modes = localized(() => ({off:t('Wyłączone'),schedule:t('Harmonogram'),vacation:t('Wyjazd'),cozy:t('Komfort')}))
const get = id => document.getElementById(id)
const nav = [...document.querySelectorAll('nav button')]
const renderStaticText = staticTranslations(document.body)
let displayedLanguage
let state, page = 'schedule', busy = false, connectionError, writes = 0, writeVersion = 0
const views = new Map()
const entities = entityFields({get,request,ids:['climate-entities','temperature-entities','valve-entities','calibration-entities']})
const renderZoneEditor = setupZoneEditor({get,request,update,entities})
const renderCalibration = setupCalibrationEditor({get,request,update,entities})
const renderDemand = setupDemand({get,request,update})
const renderWidgets = setupWidgets({get,request})

async function request(path,body,signal) {
  const options = body === undefined ? {signal} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  }
  const response = await fetch('./api/'+path,options)
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw new Error(t("Panel otrzymał nieprawidłową odpowiedź (HTTP {{0}}).", response.status))
  }
  const result = await response.json()
  if (!response.ok) throw new Error(t(result.error) ?? t("Błąd połączenia (HTTP {{0}}).", response.status))
  return result
}

function notify(message) {
  get('message').textContent = message
  get('message').hidden = !message
}

function render() {
  const preferred = panelLanguage()
  if (displayedLanguage !== preferred) {
    displayedLanguage = preferred
    useLanguage(preferred)
    setCardLanguage(preferred)
    document.documentElement.lang = language
    get('language-choice').value = preference
    renderStaticText()
    entities.paint()
    const newZone = get('zone-picker').options[0]
    if (newZone?.value === '') newZone.textContent = t('Nowa strefa')
  }

  const status = connectionError || (state && !state.connected) ? 'disconnected'
    : state?.connected ? 'connected' : 'loading'
  const connection = connectionError ?? (!state ? t('Łączenie z aplikacją…')
    : state.connected ? t('Połączono z Home Assistant')
      : (t(state.error) || t('Oczekiwanie na połączenie z Home Assistant…')))
  get('connection-status').dataset.state = status
  get('connection-status').title = connection
  if (get('connection').textContent !== connection) get('connection').textContent = connection
  get('connection-icon').querySelector('use').setAttribute('href',
    status === 'connected' ? '#icon-connected' : status === 'loading' ? '#icon-clock' : '#icon-alert')
  get('page-title').textContent = titles()[page]
  get('overview-status').hidden = !state || page === 'demand'
  get('overview-demand').hidden = !state || page !== 'demand'
  if (state && page === 'demand') {
    get('overview-enabled').textContent = t('Aktywne grzejniki · {{0}}',state.heaters.filter(h => h.enabled).length)
    const running = state.heaterStatus.filter(h => h.until).length
    get('overview-running').textContent = t('Odliczanie · {{0}}',running)
    get('overview-running').dataset.active = String(running > 0)
  }
  if (state) {
    get('overview-automation').textContent = state.automation.schedule ? t('Automatyka aktywna') : t('Automatyka wstrzymana')
    get('overview-automation').dataset.active = String(state.automation.schedule)
    get('overview-mode').textContent = modes()[state.mode] ?? state.mode
    get('overview-zones').textContent = t('Strefy · ')+state.zoneCount
    get('overview-calibration').textContent = state.automation.calibration ? t('Kalibracja aktywna') : t('Kalibracja wstrzymana')
    get('overview-calibration').dataset.active = String(state.automation.calibration)
  }
  for (const button of nav) {
    const active = button.dataset.view === page
    if (active) button.setAttribute('aria-current','page')
    else button.removeAttribute('aria-current')
    get(button.dataset.view).hidden = !active
  }
  renderZoneEditor(page === 'settings',state)
  renderCalibration(page === 'calibration',state)
  renderDemand(page === 'demand',state)
  renderWidgets(page === 'widgets',state)
  const disabled = !state || busy || !!connectionError
  const active = []
  if (state?.automation.schedule) active.push(t('sterowanie ogrzewaniem'))
  if (state?.automation.calibration) active.push(t('kalibracja głowic'))
  const lockReason = busy ? t('Trwa wykonywanie operacji.') : connectionError
    ? t('Import wymaga połączenia z aplikacją Heating Manager.') : !state
      ? t('Oczekiwanie na stan aplikacji Heating Manager.') : active.length
        ? t("Import jest wstrzymany. Aktywne: {{0}}. Wstrzymaj automatykę, aby wczytać kopię.", active.join(t(' i '))) : ''
  get('backup-lock').hidden = !lockReason
  get('backup-lock-reason').textContent = lockReason
  get('backup-pause').hidden = !active.length
  get('backup-pause').disabled = disabled
  get('backup-pause').textContent = active.length === 2 ? t('Wstrzymaj obie automatyki')
    : state?.automation.calibration ? t('Wstrzymaj kalibrację głowic') : t('Wstrzymaj sterowanie ogrzewaniem')
  get('backup').disabled = disabled
  get('import').disabled = disabled || active.length > 0
  get('backup-drop').dataset.disabled = String(get('import').disabled)
  get('migrate').hidden = !state?.hasMigration
  get('migrate').disabled = get('import').disabled || !state?.connected
  get('scheduleEnabled').disabled = disabled || !state?.connected || !state.zoneCount
  get('widgetsAdminOnly').disabled = disabled
  get('widgetsAdminOnly').checked = !!state?.widgetsAdminOnly
  get('scheduleEnabled').checked = !!state?.automation.schedule
  for (const [name,view] of views) if (name !== page) view.remove()
  if (!state || !tags[page]) return
  const view = views.get(page) ?? document.createElement(tags[page])
  views.set(page,view)
  updateView(view,state,{callApi:(method,path) => {
    if (method !== 'GET' || !path.startsWith('history/period/')) throw new Error(t('Nieobsługiwane zapytanie.'))
    return request(path)
  }},update)
  if (!view.isConnected) get(page).append(view)
}

async function update(operation,body) {
  writes++
  writeVersion++
  try {
    const result = await request(operation,body)
    if (result.revision && state?.revision === body.revision) {
      state = result
      connectionError = undefined
      render()
    }
    return result
  } finally {
    writes--
    writeVersion++
  }
}

async function action(operation,data,message) {
  if (busy) return
  busy = true
  const revision = state?.revision
  render()
  try {
    await update(operation,{revision,...data})
    if (operation === 'import') get('reload-zone-config').click()
    notify(message)
  } catch (error) {
    notify(error.message)
  } finally {
    busy = false
    render()
  }
}

function openView(view) {
  if (page === view) return
  page = view
  get('main-view').scrollTop = 0
  notify('')
  render()
}

for (const button of nav) button.addEventListener('click',() => openView(button.dataset.view))
for (const button of document.querySelectorAll('[data-open-view]')) {
  button.addEventListener('click',() => {
    const view = button.dataset.openView
    openView(view)
    nav.find(item => item.dataset.view === view)?.focus({preventScroll:true})
  })
}
for (const button of document.querySelectorAll('[data-guide-target]')) {
  button.addEventListener('click',() => {
    const heading = get(button.dataset.guideTarget)
    heading.scrollIntoView({block:'start'})
    heading.focus({preventScroll:true})
  })
}
get('language-choice').addEventListener('change',event => {
  setPreference(event.target.value)
  render()
})
get('widgetsAdminOnly').addEventListener('change',event => {
  void action('widget-access',{adminOnly:event.target.checked},t('Zapisano ustawienia sterowania.'))
})
get('scheduleEnabled').addEventListener('change',event => {
  void action('automation',{automation:{...state.automation,schedule:event.target.checked}},t('Zapisano ustawienia sterowania.'))
})
get('backup-pause').addEventListener('click',() => {
  void action('automation',{automation:{schedule:false,calibration:false}},t('Automatyka wstrzymana. Możesz wczytać kopię.'))
})
get('import').addEventListener('click',() => get('file').click())
async function restoreBackup(files) {
  if (get('import').disabled || !files.length) return
  if (files.length !== 1) {
    notify(t('Wybierz jedną kopię konfiguracji.'))
    return
  }
  const [file] = files
  try {
    if (file.size > 1024*1024) throw new Error(t('Plik przekracza 1 MB.'))
    let config
    try {
      config = JSON.parse(await file.text())
    } catch {
      throw new Error(t('Nie można odczytać kopii. Wybierz poprawny plik JSON.'))
    }
    if (!get('import').disabled) await action('import',{config},t('Zaimportowano konfigurację.'))
  } catch (error) {
    notify(error.message)
  }
}

get('file').addEventListener('change',event => {
  const files = Array.from(event.target.files)
  event.target.value = ''
  void restoreBackup(files)
})

const dropZone = get('backup-drop')
dropZone.addEventListener('dragover',event => {
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const enabled = !get('import').disabled
  event.dataTransfer.dropEffect = enabled ? 'copy' : 'none'
  dropZone.classList.toggle('dragging',enabled)
})
dropZone.addEventListener('dragleave',event => {
  if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragging')
})
dropZone.addEventListener('drop',event => {
  event.preventDefault()
  dropZone.classList.remove('dragging')
  void restoreBackup(Array.from(event.dataTransfer.files))
})

get('migrate').addEventListener('click',() => void action('migrate',{},t('Zaimportowano harmonogram, ustawienia i tryb.')))
get('backup').addEventListener('click',async () => {
  try {
    const config = await request('backup')
    const url = URL.createObjectURL(new Blob([JSON.stringify(config,null,2)+'\n'],{type:'application/json'}))
    const link = document.createElement('a')
    link.href = url
    link.download = 'heating-manager-backup.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url),1000)
  } catch (error) {
    notify(error.message)
  }
})

async function refreshState() {
  const startedAt = writeVersion
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(),8000)
  try {
    const snapshot = await request('state',undefined,controller.signal)
    if (!writes && startedAt === writeVersion) {
      state = snapshot
      connectionError = undefined
      render()
    }
  } catch (error) {
    if (!writes && startedAt === writeVersion) {
      connectionError = controller.signal.aborted
        ? t('Heating Manager nie odpowiedział na czas. Ponawiam połączenie…')
        : t("Nie udało się połączyć z Heating Manager. {{0}}", error.message)
      render()
    }
  } finally {
    clearTimeout(timeout)
    setTimeout(refreshState,2500)
  }
}

render()
void refreshState()
