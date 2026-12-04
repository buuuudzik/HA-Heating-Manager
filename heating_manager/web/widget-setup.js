import {updateView} from './heating-manager.js'

const tags = {
  schedule:'heating-manager-heating-schedule-view',
  history:'heating-manager-temperature-history-view',
  diagnostics:'heating-manager-diagnostics-view',
}

export function setupWidgets({get,request}) {
  const install = get('widget-install')
  const refresh = get('widget-refresh')
  const configure = get('widget-configure')
  const preview = get('widget-preview')
  const previewButton = get('widget-preview-button')
  let shown = false, snapshot, previewTag, card
  let filesPending = false, configPending = false

  const showFiles = ({state,resource}) => {
    get('widget-files-status').textContent = {
      current:'Pliki kart i integracji są aktualne.',
      outdated:'Pliki kart lub integracji wymagają aktualizacji.',
      missing:'Pliki kart i integracji czekają na instalację.',
    }[state]
    install.querySelector('span').textContent = {
      current:'Zainstaluj ponownie',outdated:'Zaktualizuj karty i integrację',missing:'Zainstaluj karty i integrację',
    }[state]
    get('widget-resource-yaml').textContent = '- url: '+resource+'\n  type: module'
  }

  async function files(write = false) {
    if (filesPending) return
    filesPending = install.disabled = refresh.disabled = true
    try {
      showFiles(await request(write ? 'cards/install' : 'cards/status',write ? {} : undefined))
    } catch (error) {
      get('widget-files-status').textContent = error.message
    } finally {
      filesPending = install.disabled = refresh.disabled = false
    }
  }

  async function configuration(write = false) {
    if (configPending) return
    configPending = configure.disabled = true
    try {
      const result = await request('cards/integration-config',write ? {} : undefined)
      get('widget-integration-yaml').textContent = result.entry
      get('widget-config-status').textContent = result.changed
        ? 'Dopisano wpis z komentarzem. Uruchom ponownie Home Assistant.'
        : result.configured ? 'Wpis jest już w configuration.yaml.'
        : result.editable ? 'W configuration.yaml brakuje wpisu Heating Manager.'
        : 'Zapis konfiguracji jest dostępny w dodatku Home Assistant.'
      configure.disabled = result.configured || !result.editable
    } catch (error) {
      get('widget-config-status').textContent = error.message
      configure.disabled = !write
    } finally {
      configPending = false
    }
  }

  install.addEventListener('click',() => void files(true))
  refresh.addEventListener('click',() => {void files();void configuration()})
  configure.addEventListener('click',() => void configuration(true))

  for (const button of document.querySelectorAll('#widgets [data-copy]')) {
    button.addEventListener('click',async () => {
      const output = get(button.dataset.copy)
      const notice = get('widget-copy-status')
      try {
        await navigator.clipboard.writeText(output.textContent)
        notice.textContent = 'Skopiowano YAML.'
      } catch {
        const selection = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(output)
        selection.removeAllRanges()
        selection.addRange(range)
        notice.textContent = 'Zaznaczono YAML. Skopiuj go skrótem klawiaturowym.'
      }
      button.after(notice)
      notice.hidden = false
    })
  }

  function build() {
    const type = get('widget-type').value
    const title = get('widget-title').value.trim()
    const white = type === 'schedule' && get('widget-white').checked
    get('widget-white-option').hidden = type !== 'schedule'
    const options = {...(title ? {title} : {}),...(white ? {white_background:true} : {})}
    get('widget-card-yaml').textContent = ['type: custom:heating-manager-'+type,
      ...(title ? ['title: '+JSON.stringify(title)] : []),...(white ? ['white_background: true'] : [])].join('\n')
    if (!shown || preview.hidden || !snapshot) return
    if (previewTag !== tags[type] || !card) {
      previewTag = tags[type]
      card = document.createElement(previewTag)
    }
    updateView(card,snapshot,{callApi:(method,path) => {
      if (method !== 'GET' || !path.startsWith('history/period/')) throw new Error('Nieobsługiwane zapytanie.')
      return request(path)
    }},async () => {throw new Error('Zapis jest dostępny na karcie lub w zakładce Harmonogram.')},options)
    if (!card.isConnected) get('widget-preview-card').replaceChildren(card)
  }

  for (const id of ['widget-type','widget-title','widget-white']) get(id).addEventListener('input',build)
  previewButton.addEventListener('click',() => {
    preview.hidden = !preview.hidden
    previewButton.setAttribute('aria-expanded',String(!preview.hidden))
    previewButton.textContent = preview.hidden ? 'Pokaż podgląd' : 'Ukryj podgląd'
    if (preview.hidden) card?.remove()
    else build()
  })

  return (visible,state) => {
    if (visible && !shown) {
      void files()
      void configuration()
    }
    shown = visible
    snapshot = state
    if (shown) build()
    else card?.remove()
  }
}
