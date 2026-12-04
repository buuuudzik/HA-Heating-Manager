import {LitElement,html,css} from 'lit'
import {HeatingSchedule} from './heating-schedule.js'
import {TemperatureHistory} from './temperature-history.js'

const labels = {
  paused:'Wstrzymana', disabled:'Wyłączona', waiting:'Oczekiwanie na odczyt', invalid_data:'Brak danych', cooldown:'Oczekiwanie', out_of_range:'Poza zakresem',
  unchanged:'Bez zmian', command_sent:'Wysłano korektę', confirmed:'Potwierdzono', error:'Błąd',
  unavailable:'Niedostępna', changing:'Zmienia się', stale:'Bez zmian od dłuższego czasu',
  sent:'Wysłano nastawę', awaiting_confirmation:'Oczekuje na potwierdzenie', in_sync:'Zgodna',
  invalid_target:'Nieprawidłowa nastawa', turning_off:'Wyłączanie', off:'Wyłączona', turning_on:'Włączanie',
  climate_unavailable:'Głowica niedostępna', deferred:'Odłożona',
}

function makeHelper(state) {
  return state?.heating ? {state:'on',revision:state.revision,attributes:state} : null
}

export function updateView(element,state,hass,update,config = {}) {
  const resolvedConfig = {...config,time_zone:config.time_zone ?? state?.timeZone ?? hass?.config?.time_zone}
  if (JSON.stringify(resolvedConfig) !== element.managerConfig) {
    element.setConfig(resolvedConfig)
    element.managerConfig = JSON.stringify(resolvedConfig)
  }
  element.hass = {
    states:{...(state?.entities ?? {}),...(hass?.states ?? {})},
    config:{...hass?.config,time_zone:state?.timeZone ?? hass?.config?.time_zone,
      unit_system:{...hass?.config?.unit_system,temperature:state?.unit ?? hass?.config?.unit_system?.temperature}},
    application:{state,helper:makeHelper(state),update,makeHelper},
    callApi:(...args) => hass.callApi(...args),
  }
}

class HeatingDiagnostics extends LitElement {
  static properties = {hass:{}}
  static styles = css`
    :host {display:block}
    section {padding: 16px}
    h2 {margin:0 0 12px;font-size:1.15rem}
    .table {overflow:auto}
    table {width:100%;border-collapse:collapse;text-align:left}
    td,th {padding:8px;border-bottom:1px solid var(--divider-color,#dce1e8);vertical-align:top}
    details {margin-top:12px}
    pre {white-space:pre-wrap;overflow-wrap:anywhere}
    .secondary {color:var(--secondary-text-color,#59636e)}
  `
  setConfig(config) {this.config = config;this.requestUpdate()}
  render() {
    const state = this.hass?.application.state
    if (!state) return html`<ha-card><section>Oczekiwanie na dane aplikacji.</section></ha-card>`
    const number = value => Number.isFinite(value) ? Number(value.toFixed(2)).toLocaleString('pl') : '—'
    return html`<ha-card><section>
      <h2>${this.config?.title || 'Diagnostyka ogrzewania'}</h2>
      <p class="secondary">Harmonogram ${state.automation.schedule ? 'aktywny' : 'wstrzymany'} · Kalibracja ${state.automation.calibration ? 'aktywna' : 'wstrzymana'}</p>
      ${state.error ? html`<p>${state.error}</p>` : ''}
      ${state.diagnostics?.error ? html`<p>${state.diagnostics.error}</p>` : ''}
      <div class="table"><table>
        <thead><tr><th>Strefa</th><th>Nastawa</th><th>Decyzja</th></tr></thead>
        <tbody>${Object.entries(state.diagnostics?.zones ?? {}).map(([key,zone]) => html`
          <tr><th scope="row">${state.heating?.zones?.[key]?.name ?? key}</th><td>${number(zone.targetTemperature)}</td>
            <td>${labels[zone.reason] ?? zone.reason}</td></tr>`)}</tbody>
      </table></div>
      <h3>Kalibracja głowic</h3>
      ${state.calibrationError ? html`<p>${state.calibrationError}</p>` : ''}
      <div class="table"><table>
        <thead><tr><th>Strefa</th><th>Pomieszczenie</th><th>Głowica</th><th>Korekta</th><th>Stan</th></tr></thead>
        <tbody>${Object.values(state.calibration).map(zone => html`
          <tr><th scope="row">${zone.name}</th><td>${number(zone.realTemp)}</td>
            <td>${number(zone.correctedTemp)}</td><td>${number(zone.offsetTemp)} → ${number(zone.desiredOffset)}</td>
            <td>${labels[zone.status] ?? zone.status}
              ${zone.temperatureStatus ? html`<div>${labels[zone.temperatureStatus]} ${zone.temperatureStalePeriods?.join(', ')}</div>` : ''}
              ${zone.controlError || zone.reason || ''}</td></tr>`)}</tbody>
      </table></div>
      ${Object.entries(state.serviceErrors).map(([id,error]) => html`<p>${id} · ${error}</p>`)}
      <details><summary>Dane aplikacji</summary><pre>${JSON.stringify({
        heating:state.heating,diagnostics:state.diagnostics,calibration:state.calibration,
      },null,2)}</pre></details>
    </section></ha-card>`
  }
}
customElements.define('heating-manager-diagnostics-view',HeatingDiagnostics)

function register(name, title, View) {
  class DashboardCard extends HTMLElement {
    setConfig(config) {
      this.config = config
      this.renderState()
    }
    getCardSize() {return this.view?.getCardSize?.() ?? 4}
    getGridOptions() {return this.view?.getGridOptions?.() ?? (View === TemperatureHistory ? {rows:'auto',columns:'full',min_columns:6} : {rows:'auto'})}
    static getStubConfig() {return {type:'custom:'+name}}
    set hass(hass) {
      const changed = this.managerHass?.connection !== hass.connection
      this.managerHass = hass
      if (changed) {
        this.stop()
        this.state = null
      }
      this.start()
      this.renderState()
    }
    connectedCallback() {this.start();this.renderState()}
    disconnectedCallback() {this.stop()}
    stop() {
      ++this.generation
      this.unsubscribe?.()
      this.unsubscribe = null
      this.waiting = false
      clearTimeout(this.retry)
      this.retry = null
    }
    start() {
      const connection = this.managerHass?.connection
      if (!connection || !this.isConnected || this.unsubscribe || this.waiting || this.retry) return
      this.waiting = true
      const generation = this.generation
      connection.subscribeMessage(state => {
        if (generation !== this.generation) return
        this.state = state
        this.failure = null
        this.renderState()
      },{type:'heating_manager/subscribe'}).then(unsubscribe => {
        if (generation !== this.generation) return unsubscribe()
        this.waiting = false
        this.unsubscribe = unsubscribe
      }).catch(error => {
        if (generation !== this.generation) return
        this.waiting = false
        this.failure = error.message || 'Nie można połączyć się z integracją Heating Manager.'
        this.renderState()
        this.retry = setTimeout(() => {this.retry = null;this.start()},5000)
      })
    }
    constructor() {super();this.generation = 0}
    renderState() {
      if (!this.config || !this.managerHass) return
      if (!this.state) {
        this.view = null
        const status = document.createElement('ha-card')
        const message = document.createElement('p')
        message.style.padding = '0 16px'
        message.textContent = this.failure ?? 'Oczekiwanie na Heating Manager…'
        status.append(message)
        this.replaceChildren(status)
        return
      }
      if (!this.view) {
        this.view = new View()
        this.replaceChildren(this.view)
      }
      updateView(this.view,this.state,this.managerHass,(operation,body) =>
        this.managerHass.callWS({type:'heating_manager/update',operation,body}),this.config)
    }
  }

  customElements.define(name,DashboardCard)
  window.customCards = window.customCards || []
  window.customCards.push({type:name,name:title})
}
register('heating-manager-schedule','Heating Manager · Harmonogram',HeatingSchedule)
register('heating-manager-history','Heating Manager · Historia temperatur',TemperatureHistory)
register('heating-manager-diagnostics','Heating Manager · Diagnostyka i kalibracja',HeatingDiagnostics)
