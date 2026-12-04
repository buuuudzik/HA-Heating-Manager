import {updateView} from './heating-manager.js'

customElements.define('ha-card',class extends HTMLElement {
  constructor() {
    super()
    const shadow = this.attachShadow({mode:'open'})
    const style = document.createElement('style')
    style.textContent = ':host{display:block;color:var(--primary-text-color);background:var(--card-background-color);border:1px solid var(--divider-color);border-radius:14px}'
    shadow.append(style,document.createElement('slot'))
  }
})

const tags = {
  schedule:'heating-manager-heating-schedule-view',
  history:'heating-manager-temperature-history-view',
  diagnostics:'heating-manager-diagnostics-view',
}
const get = id => document.getElementById(id)
const nav = [...document.querySelectorAll('nav button')]
let state, page = 'schedule', busy = false
const views = new Map()

async function request(path,body) {
  const options = body === undefined ? {} : {
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),
  }
  const response = await fetch('./api/'+path,options)
  const result = await response.json()
  if (!response.ok) throw new Error(result.error ?? 'Błąd połączenia')
  return result
}

function notify(message) {
  get('message').textContent = message
  get('message').hidden = !message
}

function render() {
  get('connection').textContent = !state ? 'Łączenie z aplikacją…'
    : state.connected ? `Połączono z Home Assistant · Strefy: ${state.zoneCount}`
    : (state.error || 'Oczekiwanie na połączenie z Home Assistant…')
  for (const button of nav) {
    const active = button.dataset.view === page
    button.setAttribute('aria-pressed',String(active))
    get(button.dataset.view).hidden = !active
  }
  const disabled = !state || busy
  get('backup').disabled = disabled
  get('import').disabled = disabled || state.automation.schedule || state.automation.calibration
  get('migrate').hidden = !state?.hasMigration
  get('migrate').disabled = get('import').disabled || !state?.connected
  for (const name of ['schedule','calibration']) {
    const checkbox = get(name+'Enabled')
    checkbox.disabled = disabled || !state?.connected || (name === 'schedule' && !state.zoneCount)
    checkbox.checked = !!state?.automation[name]
  }
  for (const [name,view] of views) if (name !== page) view.remove()
  if (!state || !tags[page]) return
  const view = views.get(page) ?? document.createElement(tags[page])
  views.set(page,view)
  updateView(view,state,{callApi:(method,path) => {
    if (method !== 'GET' || !path.startsWith('history/period/')) throw new Error('Nieobsługiwane zapytanie.')
    return request(path)
  }},update)
  if (!view.isConnected) get(page).append(view)
}

async function update(operation,body) {
  return request(operation,body)
}

async function action(operation,data,message) {
  if (busy) return
  busy = true
  const revision = state?.revision
  render()
  try {
    const result = await request(operation,{revision,...data})
    if (result.revision && state?.revision === revision) state = result
    notify(message)
  } catch (error) {
    notify(error.message)
  } finally {
    busy = false
    render()
  }
}

for (const button of nav) button.addEventListener('click',() => {
  page = button.dataset.view
  notify('')
  render()
})
for (const name of ['schedule','calibration']) get(name+'Enabled').addEventListener('change',event => {
  void action('automation',{automation:{...state.automation,[name]:event.target.checked}},'Zapisano ustawienia sterowania.')
})
get('import').addEventListener('click',() => get('file').click())
get('file').addEventListener('change',async event => {
  const [file] = event.target.files
  event.target.value = ''
  if (!file) return
  try {
    if (file.size > 1024*1024) throw new Error('Plik przekracza 1 MB.')
    const config = JSON.parse(await file.text())
    await action('import',{config},'Zaimportowano konfigurację.')
  } catch (error) {
    notify(error.message)
  }
})
get('migrate').addEventListener('click',() => void action('migrate',{},'Zaimportowano harmonogram, ustawienia i tryb.'))
get('install').addEventListener('click',() => void action('install',{},'Zainstalowano pliki kart oraz integrację.'))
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

async function listen() {
  while (true) {
    try {
      const response = await fetch('./api/live')
      if (!response.ok || !response.body) throw new Error('Aplikacja jest niedostępna.')
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader()
      let pending = ''
      try {
        while (true) {
          const {value,done} = await reader.read()
          if (done) break
          pending += value
          const lines = pending.split('\n')
          pending = lines.pop()
          for (const line of lines) if (line.trim()) {
            state = JSON.parse(line)
            render()
          }
        }
      } finally {
        await reader.cancel().catch(() => {})
      }
    } catch (error) {
      get('connection').textContent = error.message
    }
    await new Promise(resolve => setTimeout(resolve,2000))
  }
}

render()
void listen()
