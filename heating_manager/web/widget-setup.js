import {t} from './locale.js'
import {updateView} from './heating-manager.js'

const tags = {
  demand:'heating-manager-demand-view',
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

  const showFiles = ({state,resource,coreState}) => {
    get('widget-files-status').textContent = {
      current:t('Pliki kart i integracji są aktualne.'),
      outdated:t('Pliki kart lub integracji wymagają aktualizacji.'),
      missing:t('Pliki kart i integracji czekają na instalację.'),
    }[state]
    install.querySelector('span').textContent = {
      current:t('Zainstaluj ponownie'),outdated:t('Zaktualizuj karty i integrację'),missing:t('Zainstaluj karty i integrację'),
    }[state]
    get('widget-core-status').textContent = state === 'current' ? {
      current:t('Home Assistant Core obsługuje podgląd widżetów dla zwykłych kont.'),
      restart:t('Sprawdź wpis heating_manager: i zrestartuj Home Assistant Core, aby wczytać integrację widżetów.'),
      unknown:t('Nie udało się potwierdzić integracji widżetów w Home Assistant Core.'),
    }[coreState] ?? '' : ''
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
        ? t('Dopisano wpis z komentarzem. Uruchom ponownie Home Assistant.')
        : result.configured ? t('Wpis jest już w configuration.yaml.')
        : result.editable ? t('W configuration.yaml brakuje wpisu Heating Manager.')
        : t('Zapis konfiguracji jest dostępny w dodatku Home Assistant.')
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
        notice.textContent = t('Skopiowano YAML.')
      } catch {
        const selection = window.getSelection()
        const range = document.createRange()
        range.selectNodeContents(output)
        selection.removeAllRanges()
        selection.addRange(range)
        notice.textContent = t('Zaznaczono YAML. Skopiuj go skrótem klawiaturowym.')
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
    const demand = type === 'demand'
    const picker = get('widget-heater')
    get('widget-heater-field').hidden = !demand
    if (demand) {
      const heaters = snapshot?.heaters ?? []
      const key = JSON.stringify(heaters.map(h => [h.name,h.output]))
      if (picker.signature !== key) {
        const previous = picker.value
        picker.signature = key
        picker.replaceChildren(...heaters.map(h => new Option(h.name+' · '+h.output,h.output)))
        if (heaters.some(h => h.output === previous)) picker.value = previous
      }
    }
    const output = demand ? picker.value : ''
    const options = {...(demand ? {output,preview:true} : {}),...(title ? {title} : {}),...(white ? {white_background:true} : {})}
    get('widget-card-yaml').textContent = ['type: custom:heating-manager-'+type,
      ...(output ? ['output: '+output] : []),
      ...(title ? ['title: '+JSON.stringify(title)] : []),...(white ? ['white_background: true'] : [])].join('\n')
    if (demand && !output) get('widget-card-yaml').textContent = t('Najpierw dodaj grzejnik w zakładce Na żądanie.')
    get('widget-card-yaml').closest('.widget-builder').querySelector('[data-copy="widget-card-yaml"]').disabled = demand && !output
    if (!shown || preview.hidden || !snapshot) return
    if (previewTag !== tags[type] || !card) {
      previewTag = tags[type]
      card = document.createElement(previewTag)
    }
    updateView(card,snapshot,{callApi:(method,path) => {
      if (method !== 'GET' || !path.startsWith('history/period/')) throw new Error(t('Nieobsługiwane zapytanie.'))
      return request(path)
    }},async () => {throw new Error(t('Zapis jest dostępny na karcie lub w zakładce Harmonogram.'))},options)
    if (!card.isConnected) get('widget-preview-card').replaceChildren(card)
  }

  for (const id of ['widget-type','widget-title','widget-white','widget-heater']) get(id).addEventListener('input',build)
  previewButton.addEventListener('click',() => {
    preview.hidden = !preview.hidden
    previewButton.setAttribute('aria-expanded',String(!preview.hidden))
    previewButton.textContent = preview.hidden ? t('Pokaż podgląd') : t('Ukryj podgląd')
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
