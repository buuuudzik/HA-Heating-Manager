import {LitElement,html,css} from 'lit'
import {language,t} from '../web/locale.js'

class HeaterTimer extends LitElement {
  static properties = {until:{type:Number},minutes:{type:Number}}
  static styles = css`
    :host {display:block;margin:12px 0;color:var(--primary-text-color,inherit)}
    .track {height:10px;border-radius:20px;background:var(--divider-color,#dce5dc);overflow:hidden}
    .fill {height:100%;border-radius:inherit;background:linear-gradient(90deg,#23846a,#52be8c);
      transition:width 1s linear;position:relative}
    .fill::after {content:"";position:absolute;right:3px;top:3px;width:4px;height:4px;background:white;border-radius:50%}
    .label {display:flex;justify-content:space-between;align-items:baseline;gap:8px;
      color:var(--secondary-text-color,#66756e);font-size:.85em;margin-bottom:6px;font-variant-numeric:tabular-nums}
    strong {color:var(--primary-text-color,inherit);font-size:1.15em}
    @media(prefers-reduced-motion:reduce){.fill{transition:none}}
  `
  connectedCallback() {
    super.connectedCallback()
    this.tick = setInterval(()=>this.requestUpdate(),1000)
  }
  disconnectedCallback() {
    clearInterval(this.tick)
    super.disconnectedCallback()
  }
  render() {
    const left = Math.max(0,Math.ceil((this.until-Date.now())/1000))
    const percent = Math.min(100,left*100/(this.minutes*60))
    const clock = Math.floor(left/60)+':'+String(left%60).padStart(2,'0')
    const end = new Date(this.until).toLocaleTimeString(language,{hour:'2-digit',minute:'2-digit'})
    return html`<div class="label"><strong>${t('Pozostało {{0}}',clock)}</strong>
      <span>${t('Koniec o {{0}}',end)}</span></div>
      <div class="track" role="progressbar" aria-label=${t('Pozostały czas grzania')}
        aria-valuenow=${Math.round(percent)} aria-valuetext=${clock} aria-valuemin="0" aria-valuemax="100">
        <div class="fill" style=${'width:'+percent+'%'}></div>
      </div>`
  }
}
customElements.define('heating-manager-timer',HeaterTimer)

export class DemandCard extends LitElement {
  static properties = {hass:{},config:{},busy:{state:true},error:{state:true}}
  static styles = css`
    :host{display:block;color:var(--primary-text-color)}
    section {padding:16px}
    header,.controls {display:flex;align-items:center;gap:10px;flex-wrap:wrap}
    h2 {margin:0;font-size:1.12em;flex:1;overflow-wrap:anywhere}
    .icon {display:grid;place-items:center;width:36px;height:36px;border-radius:10px;background:#2797751c;color:var(--green,#279775)}
    svg {width:23px;stroke:currentColor;fill:none;stroke-width:2;stroke-linecap:round}
    .badge {font-size:.86em;border-radius:20px;padding:4px 10px;background:var(--secondary-background-color,#8989891a)}
    .on {background:#27977522;color:var(--green,#279775)}
    .info {margin:10px 0;color:var(--secondary-text-color,#66756e);font-size:.92em}
    button {flex:1 1 124px;padding:10px;border:1px solid var(--divider-color,#dce5dc);border-radius:10px;
      background:transparent;font:inherit;font-weight:550;color:inherit;cursor:pointer}
    button:first-child {background:#20664e;color:white;border-color:transparent}
    button:disabled {opacity:.5;cursor:default}
    [role=alert] {color:var(--error-color,#b63d31)}
  `
  setConfig(config) {this.config=config;this.error=null}
  getCardSize() {return 3}
  async control(output,action) {
    if (this.busy || this.config.preview) return
    this.busy=true
    this.error=null
    try {
      const {state,update} = this.hass.application
      await update('heater-timer',{output,action,revision:state.revision})
    } catch (error) {this.error=error.message}
    finally {this.busy=false}
  }
  render() {
    const state=this.hass?.application?.state
    if (!state) return html``
    const heaters=state.widgetHeaters ?? state.heaterStatus
    const h=this.config.output ? heaters?.find(row=>row.output===this.config.output) : heaters?.length===1 ? heaters[0] : null
    if (!h) return html`<ha-card><section>${t(!heaters
      ? 'Sprawdź wpis heating_manager: i zrestartuj Home Assistant Core, aby wczytać integrację widżetów.'
      : 'Wybierz dostępny grzejnik w konfiguracji karty.')}</section></ha-card>`
    const readOnly=this.config.preview || (state.limited && !h.canControl)
    const reason=!state.connected ? 'Brak połączenia z Home Assistant' : h.stopping ? 'Wyłączanie…'
      : h.blocked==='warm' ? 'Osiągnięty próg' : h.blocked==='missing' ? 'Brak temperatury'
      : h.blocked ? 'Grzejnik zablokowany' : h.until ? 'Odliczanie' : 'Oczekiwanie'
    return html`<ha-card><section>
      <header><span class="icon"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h18M3 16h18M6 5v14m4-14v14m4-14v14m4-14v14"/></svg></span>
        <h2>${this.config.title || h.name}</h2>
        <span class=${h.actual==='on'?'badge on':'badge'}>${t(h.actual==='on'?'Włączony':h.actual==='off'?'Wyłączony':'Stan niedostępny')}</span>
      </header>
      <div class="info">${t(reason)} · ${h.minutes} min</div>
      ${h.until ? html`<heating-manager-timer .until=${h.until} .minutes=${h.minutes}></heating-manager-timer>` : ''}
      ${readOnly ? html`<small>${t('Podgląd bez sterowania')}</small>` : html`
        <div class="controls">
          <button ?disabled=${this.busy || !state.connected || !!h.blocked || h.stopping}
            @click=${()=>this.control(h.output,'restart')}>${t(h.until?'Odlicz od nowa':'Włącz na {{0}} min',h.minutes)}</button>
          <button ?disabled=${this.busy || h.stopping || (!h.until && h.actual!=='on')}
            @click=${()=>this.control(h.output,'stop')}>${t('Wyłącz wcześniej')}</button>
        </div>`}
      ${this.error || h.failed || h.error ? html`<p role="alert">${this.error || t('Nie udało się sterować grzejnikiem.')}</p>` : ''}
    </section></ha-card>`
  }
}
customElements.define('heating-manager-demand-view',DemandCard)
