import {
  LitElement,
  html as litHtml,
  css,
  svg as litSvg,
} from "lit";
import {t, localized, language, localizedTemplate} from '../web/locale.js'

const html = localizedTemplate(litHtml)
const svg = localizedTemplate(litSvg)

function icon(path) {
  return svg`<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">
    <path d=${path} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path>
  </svg>`;
}

const CARD_VERSION = "1.0.3";
const REFRESH_INTERVAL = 300000;
const METRICS = localized(() => ([
  { key: "room", label: t("Temp. aktualna"), short: t("Pomieszczenie"), dash: "", width: 1.25, attribute: null },
  { key: "target", label: t("Temp. zadana"), short: t("Zadana"), dash: "6 4", width: 1, attribute: "temperature" },
  { key: "regulator", label: t("Temp. regulatora"), short: t("Regulator"), dash: "0.1 4", width: 1.25, attribute: "current_temperature" },
]));
const COLORS = ["#d06a38", "#258e99", "#8564cc", "#c54d86", "#56934c", "#b48723", "#4d7fcd", "#aa6052"];
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const finite = (value) => typeof value === "number" && Number.isFinite(value);

function normalizeConfig(config) {
  if (!object(config)) throw new Error(t("Podaj konfigurację karty temperature-history."));
  if (config.title !== undefined && typeof config.title !== "string") throw new Error(t("title musi być tekstem."));
  if (config.time_zone !== undefined) {
    if (typeof config.time_zone !== "string" || !config.time_zone.trim()) throw new Error(t("Podaj strefę czasową IANA."));
    new Intl.DateTimeFormat(language, { timeZone: config.time_zone }).format();
  }
  return { ...config };
}

function calendarDate(time, timeZone) {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date(time));
  const get = (type) => parts.find((part) => part.type === type).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
}

function shiftDate(date, days) {
  const time = new Date(`${date}T12:00:00Z`);
  time.setUTCDate(time.getUTCDate() + days);
  return time.toISOString().slice(0, 10);
}

function midnight(date, timeZone) {
  const target = Date.parse(`${date}T00:00:00Z`);
  let time = target;
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  for (let attempt = 0; attempt < 8; attempt++) {
    const parts = formatter.formatToParts(new Date(time));
    const get = (type) => Number(parts.find((part) => part.type === type).value);
    const actual = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second"));
    if (actual === target) return time;
    time += target - actual;
  }
  throw new Error(t("Nie można wyznaczyć początku dnia w wybranej strefie czasowej."));
}

function calendarRange(date, view, timeZone) {
  let first = date;
  if (view === "week") {
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    first = shiftDate(date, -((weekday + 6) % 7));
  }
  const next = shiftDate(first, view === "week" ? 7 : 1);
  return { date: first, next, start: midnight(first, timeZone), end: midnight(next, timeZone) };
}

function celsius(value, unit) {
  return !finite(value) ? null : unit === "°C" ? value : unit === "°F" ? (value - 32) * 5 / 9 : null;
}

function reading(state, metric, fallbackUnit) {
  if (!state || typeof state.state !== "string" || !state.state.trim() ||
      ["unknown", "unavailable"].includes(state.state)) return null;
  const attributes = state.attributes || {};
  const raw = metric.attribute ? attributes[metric.attribute] :
    state.state.trim() ? Number(state.state) : NaN;
  const unit = metric.attribute
    ? attributes.temperature_unit || attributes.unit_of_measurement || fallbackUnit
    : attributes.unit_of_measurement;
  return celsius(raw, unit);
}

function zoneSources(zones) {
  return [...new Set(zones.flatMap((zone) => METRICS().map((metric) => sourceFor(zone, metric))).filter(Boolean))].sort();
}

function sourceFor(zone, metric) {
  const id = metric.key === "room" ? zone.temperatureSensor : zone.climate;
  const domain = metric.key === "room" ? "sensor" : "climate";
  return typeof id === "string" && new RegExp(`^${domain}\\.[a-z0-9_]+$`).test(id) ? id : null;
}

function parseHistory(groups, ids) {
  if (!Array.isArray(groups) || groups.some((group) => !Array.isArray(group))) {
    throw new Error(t("Nieprawidłowa odpowiedź historii HA."));
  }
  const result = Object.fromEntries(ids.map((id) => [id, []]));
  for (const group of groups) {
    for (const state of group) {
      if (!object(state) || typeof state.entity_id !== "string" || !Object.hasOwn(result, state.entity_id)) continue;
      const time = Date.parse(state.last_updated || state.last_changed);
      if (!Number.isFinite(time)) throw new Error(t("Historia {{0}} zawiera nieprawidłowy czas odczytu.", state.entity_id));
      result[state.entity_id].push({ time, state });
    }
  }
  for (const entries of Object.values(result)) entries.sort((a, b) => a.time - b.time);
  return result;
}

function valueAt(points, time) {
  let low = 0;
  let high = points.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    if (points[mid].time <= time) { found = mid; low = mid + 1; }
    else high = mid - 1;
  }
  return found < 0 ? null : points[found].value;
}

function seriesPoints(entries, metric, fallbackUnit, start, end) {
  const points = [];
  let initial = null;
  for (const entry of entries) {
    if (entry.time > end) break;
    const value = reading(entry.state, metric, fallbackUnit);
    if (entry.time <= start) initial = value;
    else if (!points.length || points[points.length - 1].value !== value) {
      points.push({ time: entry.time, value });
    }
  }
  points.unshift({ time: start, value: initial });
  return points;
}

function compactPoints(points, start, end, width) {
  if (points.length <= width * 4) return points;
  const result = [];
  let bucket = [];
  let index = -1;
  const flush = () => {
    if (!bucket.length) return;
    const valid = bucket.filter((point) => point.value !== null);
    const candidates = new Set([bucket[0], bucket[bucket.length - 1]]);
    if (valid.length) {
      candidates.add(valid.reduce((a, b) => a.value < b.value ? a : b));
      candidates.add(valid.reduce((a, b) => a.value > b.value ? a : b));
    }
    result.push(...bucket.filter((point) => candidates.has(point)));
    bucket = [];
  };
  for (const point of points) {
    const next = Math.floor((point.time - start) / Math.max(1, end - start) * width);
    if (next !== index || point.value === null || bucket[bucket.length - 1]?.value === null) flush();
    bucket.push(point);
    index = next;
  }
  flush();
  return result;
}

function chartPath(points, start, end, x, y, width) {
  const visible = compactPoints(points, start, end, width);
  let path = "";
  let previous = null;
  for (const point of visible) {
    if (point.value === null) {
      if (previous) path += `H${x(point.time).toFixed(2)}`;
      previous = null;
      continue;
    }
    const px = x(point.time).toFixed(2);
    const py = y(point.value).toFixed(2);
    path += previous ? `H${px}V${py}` : `M${px},${py}`;
    previous = point;
  }
  if (previous) path += `H${x(end).toFixed(2)}`;
  return path;
}

function zoneColor(index) {
  return COLORS[index] || `hsl(${Math.round(index * 137.508) % 360}, 56%, 48%)`;
}

const displayValue = (value) => finite(value) ? `${value.toLocaleString(language, { maximumFractionDigits: 1, minimumFractionDigits: 1 })}°` : "—";

class TemperatureHistory extends LitElement {
  static get properties() {
    return {
      hass: {}, config: {}, view: {}, selectedDate: {}, hiddenZones: {}, hiddenMetrics: {},
      history: {}, loading: {}, error: {}, cursor: {}, _chartWidth: {}, collapsed: {},
    };
  }

  constructor() {
    super();
    this.view = "day";
    this.selectedDate = null;
    this.hiddenZones = new Set();
    this.hiddenMetrics = new Set();
    this.history = null;
    this.loading = false;
    this.error = "";
    this.cursor = null;
    this.collapsed = false;
    this._chartWidth = 600;
    this._request = 0;
    this._historyKey = "";
    this._nextRefresh = 0;
  }

  setConfig(config) {
    this.config = normalizeConfig(config);
  }

  static getStubConfig() { return {}; }
  getCardSize() { return this.collapsed ? 1 : 7; }
  getGridOptions() { return { columns: "full", min_columns: 6, rows: "auto" }; }

  connectedCallback() {
    super.connectedCallback();
    this._clock = window.setInterval(() => { this.refreshHistory(); this.requestUpdate(); }, 60000);
    this._resize = new ResizeObserver((entries) => {
      this._chartWidth = Math.max(280, Math.round(entries[0].contentRect.width - 32));
    });
    this._resize.observe(this);
    this.refreshHistory();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.clearInterval(this._clock);
    this._resize?.disconnect();
    this._request++;
    this._historyKey = "";
    this.loading = false;
  }

  updated(changed) {
    super.updated(changed);
    if (["hass", "config", "view", "selectedDate"].some((key) => changed.has(key))) this.refreshHistory();
  }

  get timeZone() {
    const zone = this.config?.time_zone || this.hass?.config?.time_zone;
    if (typeof zone !== "string" || !zone) throw new Error(t("Brak strefy czasowej HA. Podaj time_zone w konfiguracji."));
    new Intl.DateTimeFormat(language, { timeZone: zone }).format();
    return zone;
  }

  get zones() {
    const helper = this.hass?.application?.helper;
    if (!helper || !["on", "off"].includes(helper.state)) throw new Error(t("Stan aplikacji Heating Manager jest niedostępny."));
    const zones = helper.attributes?.heating?.zones;
    if (!object(zones)) throw new Error(t("Brak stref w stanie Heating Manager."));
    if (Object.values(zones).some((zone) => !object(zone))) throw new Error(t("Nieprawidłowa definicja strefy w heating.zones."));
    return Object.entries(zones).map(([id, zone]) => ({
      ...zone, id, name: typeof zone.name === "string" && zone.name.trim() ? zone.name : id,
    }));
  }

  get range() {
    return calendarRange(this.selectedDate || calendarDate(Date.now(), this.timeZone), this.view, this.timeZone);
  }

  get fallbackUnit() { return this.hass?.config?.unit_system?.temperature; }

  get sourceKey() {
    return JSON.stringify([this.timeZone, this.fallbackUnit,
      this.zones.map((zone) => [zone.id, zone.temperatureSensor, zone.climate]), this.range.start, this.range.end]);
  }

  async refreshHistory(force = false) {
    if (this.collapsed || !this.isConnected || !this.hass || !this.config) return;
    let key;
    let range;
    let ids;
    try {
      key = this.sourceKey;
      range = this.range;
      ids = zoneSources(this.zones);
    } catch (error) {
      this._request++;
      this._historyKey = "";
      this.history = null;
      this.loading = false;
      this.error = error.message || String(error);
      return;
    }
    if (key !== this._historyKey) {
      this._request++;
      this._historyKey = key;
      this.history = null;
      this.cursor = null;
      this.error = "";
      this.loading = false;
      this._nextRefresh = 0;
    }
    if (this.loading || (!force && Date.now() < this._nextRefresh)) return;
    if (!ids.length) {
      this.history = null;
      this.error = t("Brak poprawnych encji temperatureSensor / climate w strefach.");
      return;
    }
    const request = ++this._request;
    const end = Math.min(range.end - 1, Date.now());
    this.loading = true;
    this.error = "";
    this._nextRefresh = Date.now() + REFRESH_INTERVAL;
    try {
      const path = `history/period/${encodeURIComponent(new Date(range.start).toISOString())}` +
        `?filter_entity_id=${encodeURIComponent(ids.join(","))}` +
        `&end_time=${encodeURIComponent(new Date(end).toISOString())}&significant_changes_only=0`;
      const response = await this.hass.callApi("GET", path);
      const byId = parseHistory(response, ids);
      if (request !== this._request || key !== this.sourceKey) return;
      this.history = { key, byId, start: range.start, end };
    } catch (error) {
      if (request !== this._request) return;
      this.history = null;
      this.error = t("Nie udało się pobrać historii: {{0}}", error.message || String(error));
    } finally {
      if (request === this._request) this.loading = false;
    }
  }

  navigate(direction) {
    const range = this.range;
    const date = shiftDate(range.date, direction * (this.view === "week" ? 7 : 1));
    if (calendarRange(date, this.view, this.timeZone).start > Date.now()) return;
    this.selectedDate = date;
    this.cursor = null;
  }

  setView(view) {
    this.view = view;
    this.cursor = null;
  }

  today() {
    this.selectedDate = null;
    this.cursor = null;
  }

  toggleCollapsed() {
    this.collapsed = !this.collapsed;
    if (this.collapsed) {
      this._request++;
      if (this.loading) this._nextRefresh = 0;
      this.loading = false;
    } else {
      this.refreshHistory();
    }
  }

  toggleZone(id) {
    const next = new Set(this.hiddenZones);
    if (next.has(id)) next.delete(id); else next.add(id);
    this.hiddenZones = next;
  }

  get allZonesVisible() {
    const zones = this.zones;
    return zones.length > 0 && zones.every((zone) => !this.hiddenZones.has(zone.id));
  }

  toggleAllZones() {
    this.hiddenZones = this.allZonesVisible ? new Set(this.zones.map((zone) => zone.id)) : new Set();
  }

  toggleMetric(key) {
    const next = new Set(this.hiddenMetrics);
    if (next.has(key)) next.delete(key); else next.add(key);
    this.hiddenMetrics = next;
  }

  colorFor(id) { return zoneColor(this.zones.findIndex((zone) => zone.id === id)); }

  makeSeries(zones, range) {
    const sourceKey = this.sourceKey;
    const history = this.history?.key === sourceKey ? this.history : null;
    const key = JSON.stringify([sourceKey, zones.map((zone) => [zone.id, zone.name])]);
    if (this._seriesCache?.key !== key || this._seriesCache?.history !== history) {
      const end = history?.end ?? Math.min(range.end - 1, Date.now());
      const lines = zones.flatMap((zone, index) => METRICS().map((metric) => {
        const entity = sourceFor(zone, metric);
        const points = history ? seriesPoints(history.byId[entity] || [], metric, this.fallbackUnit, range.start, end) : [];
        return { zone, metric, entity, points, color: zoneColor(index) };
      }));
      this._seriesCache = { key, history, lines };
    }
    return this._seriesCache.lines.filter((line) =>
      !this.hiddenZones.has(line.zone.id) && !this.hiddenMetrics.has(line.metric.key));
  }

  historyEnd(range) {
    return Math.min(this.history?.key === this.sourceKey ? this.history.end : Date.now(), range.end - 1, Date.now());
  }

  formatTime(time, options = {}) {
    return new Intl.DateTimeFormat(language, { timeZone: this.timeZone, ...options }).format(new Date(time));
  }

  pickTime(event, range) {
    const rect = event.currentTarget.getBoundingClientRect();
    const width = this._chartWidth;
    const ratio = Math.max(0, Math.min(1, ((event.clientX - rect.left) / rect.width * width - 42) / (width - 54)));
    const end = this.historyEnd(range);
    this.cursor = Math.min(end, Math.max(range.start, Math.round((range.start + ratio * (range.end - range.start)) / 60000) * 60000));
  }

  renderChart(series, range) {
    const width = this._chartWidth;
    const left = 42;
    const right = width - 12;
    const top = 14;
    const bottom = 205;
    let min = Infinity;
    let max = -Infinity;
    for (const line of series) for (const point of line.points) {
      if (point.value !== null) { min = Math.min(min, point.value); max = Math.max(max, point.value); }
    }
    const hasData = Number.isFinite(min);
    if (!hasData) { min = 15; max = 25; }
    const padding = Math.max(0.5, (max - min) * 0.15);
    min = Math.floor((min - padding) * 2) / 2;
    max = Math.ceil((max + padding) * 2) / 2;
    const x = (time) => left + (time - range.start) / (range.end - range.start) * (right - left);
    const y = (value) => bottom - (value - min) / (max - min) * (bottom - top);
    const end = this.historyEnd(range);
    const inspection = this.cursor;
    const ticks = this.view === "week"
      ? Array.from({ length: 7 }, (_, index) => {
        const time = midnight(shiftDate(range.date, index), this.timeZone);
        return { time, label: this.formatTime(time, { weekday: "short" }) };
      })
      : Array.from({ length: 5 }, (_, index) => {
        const time = range.start + (range.end - range.start) * index / 4;
        return { time, label: this.formatTime(time, { hour: "2-digit", minute: "2-digit" }) };
      });
    return html`
      <div class="chart-shell">
        ${svg`<svg class="chart" viewBox="0 0 ${width} 239" role="img"
          aria-label="Historia temperatur w stopniach Celsjusza. Wybierz czas dotknięciem wykresu lub suwakiem poniżej."
          @pointermove="${(event) => { if (event.pointerType === "mouse" || event.buttons) this.pickTime(event, range); }}"
          @pointerdown="${(event) => this.pickTime(event, range)}">
          ${range.end > Date.now() ? svg`<rect class="future" x="${x(Date.now())}" y="${top}" width="${right - x(Date.now())}" height="${bottom - top}"/>` : ""}
          ${Array.from({ length: 5 }, (_, index) => {
            const value = min + (max - min) * index / 4;
            return svg`<g><line class="grid" x1="${left}" x2="${right}" y1="${y(value)}" y2="${y(value)}"/>
              <text class="axis" x="${left - 7}" y="${y(value) + 4}" text-anchor="end">${value.toLocaleString(language, { maximumFractionDigits: 1 })}°</text></g>`;
          })}
          ${ticks.map(({ time, label }, index) => svg`<g>
            <line class="vertical-grid" x1="${x(time)}" x2="${x(time)}" y1="${top}" y2="${bottom}"/>
            <text class="axis" x="${x(time)}" y="227" text-anchor="${index === 0 ? "start" : "middle"}">${label}</text>
          </g>`)}
          ${series.map((line) => svg`<path d="${chartPath(line.points, range.start, end, x, y, Math.ceil(right - left))}"
            fill="none" stroke="${line.color}" stroke-width="${line.metric.width}" vector-effect="non-scaling-stroke"
            stroke-dasharray="${line.metric.dash}" stroke-linecap="round" stroke-linejoin="round">
            <title>${line.zone.name} · ${line.metric.label}</title>
          </path>`)}
          ${inspection !== null ? svg`<line class="crosshair" x1="${x(inspection)}" x2="${x(inspection)}" y1="${top}" y2="${bottom}"/>
            ${series.map((line) => {
              const value = valueAt(line.points, inspection);
              return value === null ? "" : svg`<circle cx="${x(inspection)}" cy="${y(value)}" r="2.4" fill="${line.color}" class="sample-dot"/>`;
            })}` : ""}
        </svg>`}
        ${!hasData ? html`<div class="chart-empty">${this.loading ? t("Pobieranie historii…") :
          this.error ? t("Historia niedostępna") : !series.length ? t("Wybierz strefy i wartości poniżej") : t("Brak odczytów w tym okresie")}</div>` : ""}
      </div>
      <div class="inspection">
        <span>${this.cursor !== null ? this.formatTime(this.cursor, {
          day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset",
        }) : range.end > Date.now() ? t("Teraz · bieżące stany HA") : t("Koniec wybranego okresu")}</span>
        <button class="text-button" ?disabled="${this.cursor === null}" @click="${() => { this.cursor = null; }}">
          ${range.end > Date.now() ? t("Na żywo") : t("Ostatni odczyt")}
        </button>
      </div>
      <input class="timeline" type="range" min="${range.start}" max="${end}" step="${this.view === "week" ? 900000 : 60000}"
        aria-label="Czas odczytu temperatur" .value="${String(this.cursor ?? end)}"
        aria-valuetext="${this.formatTime(this.cursor ?? end, { dateStyle: "short", timeStyle: "long" })}"
        ?disabled="${!this.history || !hasData}"
        @input="${(event) => { this.cursor = event.target.valueAsNumber; }}">
    `;
  }

  renderHeader() {
    return html`
      <header><div class="heading"><span class="eyebrow">OGRZEWANIE · HISTORIA</span>
        <h2>${this.config.title || t("Temperatury stref")}</h2></div>
        <div class="header-actions">
          ${!this.collapsed ? html`<button class="icon-button" aria-label="Odśwież historię" title="Odśwież historię"
            ?disabled="${this.loading}" @click="${() => this.refreshHistory(true)}">${icon("M20 11a8 8 0 1 0-2 6 M20 4v7h-7")}</button>` : ""}
          <button class="icon-button" aria-label="${this.collapsed ? t("Rozwiń widget") : t("Zwiń widget")}"
            title="${this.collapsed ? t("Rozwiń widget") : t("Zwiń widget")}" aria-expanded="${String(!this.collapsed)}"
            aria-controls="temperature-content" @click="${this.toggleCollapsed}">
            ${icon(this.collapsed ? "m6 9 6 6 6-6" : "m6 15 6-6 6 6")}
          </button>
        </div>
      </header>`;
  }

  render() {
    if (!this.config || !this.hass) return html``;
    if (this.collapsed) return html`<ha-card><div class="content collapsed">${this.renderHeader()}
      <div id="temperature-content" hidden></div></div></ha-card>`;
    let zones;
    let range;
    try { zones = this.zones; range = this.range; }
    catch (error) {
      return html`<ha-card><div class="content">${this.renderHeader()}
        <div id="temperature-content"><p class="error" role="alert">${error.message || String(error)}</p></div></div></ha-card>`;
    }
    const series = this.makeSeries(zones, range);
    const currentPeriod = range.end > Date.now();
    const next = calendarRange(shiftDate(range.date, this.view === "week" ? 7 : 1), this.view, this.timeZone);
    const dateLabel = this.view === "week"
      ? `${this.formatTime(range.start, { day: "numeric", month: "short" })} – ${this.formatTime(midnight(shiftDate(range.next, -1), this.timeZone), { day: "numeric", month: "short", year: "numeric" })}`
      : this.formatTime(range.start, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    const metrics = METRICS().filter((metric) => !this.hiddenMetrics.has(metric.key));
    return html`
      <ha-card aria-busy="${this.loading}">
        <div class="content">
          ${this.renderHeader()}
          <div id="temperature-content">
          <div class="navigation">
            <div class="views" role="group" aria-label="Zakres wykresu">
              <button aria-pressed="${this.view === "day"}" @click="${() => this.setView("day")}">Dzień</button>
              <button aria-pressed="${this.view === "week"}" @click="${() => this.setView("week")}">Tydzień</button>
            </div>
            <button class="today" @click="${this.today}">${this.view === "week" ? t("Ten tydzień") : t("Dzisiaj")}</button>
            <div class="arrows">
              <button class="icon-button" aria-label="${this.view === "week" ? t("Poprzedni tydzień") : t("Poprzedni dzień")}"
                @click="${() => this.navigate(-1)}">${icon("m15 6-6 6 6 6")}</button>
              <button class="icon-button" aria-label="${this.view === "week" ? t("Następny tydzień") : t("Następny dzień")}"
                ?disabled="${next.start > Date.now()}" @click="${() => this.navigate(1)}">${icon("m9 6 6 6-6 6")}</button>
            </div>
          </div>
          <div class="date-label">${dateLabel}</div>
          ${this.renderChart(series, range)}
          ${this.loading ? html`<p class="notice" role="status">Pobieranie historii…</p>` : ""}
          ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ""}
          <div class="filters">
            <div class="filter-label"><span>STREFY</span><button class="text-button"
              ?disabled="${!zones.length}" @click="${this.toggleAllZones}">
              ${this.allZonesVisible ? t("Ukryj wszystkie") : t("Pokaż wszystkie")}</button></div>
            <div class="chips" role="group" aria-label="Widoczne strefy">
              ${zones.map((zone) => html`<button class="zone-chip" style="--zone-color:${this.colorFor(zone.id)}"
                aria-pressed="${!this.hiddenZones.has(zone.id)}" @click="${() => this.toggleZone(zone.id)}">
                <i></i>${zone.name}</button>`)}
            </div>
            ${!zones.length ? html`<p class="notice">Brak stref w kontekście ogrzewania.</p>` : ""}
            <div class="filter-label"><span>WARTOŚCI</span><span class="unit">°C</span></div>
            <div class="chips metric-chips" role="group" aria-label="Widoczne wartości">
              ${METRICS().map((metric) => html`<button aria-pressed="${!this.hiddenMetrics.has(metric.key)}"
                @click="${() => this.toggleMetric(metric.key)}">
                ${svg`<svg viewBox="0 0 24 6" aria-hidden="true"><path d="M1 3H23" stroke="currentColor"
                  stroke-width="${metric.width}" stroke-dasharray="${metric.dash}" stroke-linecap="round"/></svg>`}
                ${metric.label}</button>`)}
            </div>
          </div>
          ${metrics.length ? html`<div class="readings-scroll"><table>
            <caption class="sr-only">Odczyty dla wybranego czasu</caption>
            <thead><tr><th>Strefa</th>${metrics.map((metric) => html`<th scope="col">${metric.short}</th>`)}</tr></thead>
            <tbody>${zones.filter((zone) => !this.hiddenZones.has(zone.id)).map((zone) => html`
              <tr><th scope="row"><i style="background:${this.colorFor(zone.id)}"></i>${zone.name}</th>
                ${metrics.map((metric) => {
                  const entity = sourceFor(zone, metric);
                  const live = this.cursor === null && currentPeriod;
                  const line = series.find((item) => item.zone.id === zone.id && item.metric.key === metric.key);
                  const value = live ? reading(this.hass.states[entity], metric, this.fallbackUnit) :
                    valueAt(line?.points || [], this.cursor ?? this.history?.end ?? range.end - 1);
                  return html`<td title="${entity || t("Brak skonfigurowanej encji")}">${displayValue(value)}</td>`;
                })}
              </tr>`)}</tbody>
          </table></div>` : ""}
          <p class="footnote">Kolor = strefa · styl linii = rodzaj temperatury.
            Zadana = nastawa climate, regulator = jego pomiar. Luki oznaczają brak danych.</p>
          </div>
        </div>
      </ha-card>
    `;
  }

  static get styles() {
    return css`
      :host { display: block; --history-accent: var(--primary-color, #258e99); }
      * { box-sizing: border-box; }
      ha-card { display: block; overflow: hidden; color: var(--primary-text-color, #243e45);
        background: var(--ha-card-background, var(--card-background-color, white)); }
      .content { padding: 18px 16px 12px; }
      header { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 16px; }
      .heading { min-width: 0; }
      .header-actions { display: flex; gap: 6px; flex-shrink: 0; }
      .collapsed header { margin-bottom: 0; }
      .eyebrow { font-size: 9px; letter-spacing: 1.5px; font-weight: 650; color: var(--secondary-text-color, #71878c); }
      h2 { font-size: 19px; line-height: 1.3; font-weight: 650; margin: 4px 0 0; overflow-wrap: anywhere; }
      button, input { font: inherit; }
      button { cursor: pointer; border: 0; color: inherit; }
      button:disabled, input:disabled { cursor: not-allowed; opacity: .4; }
      button:focus-visible, input:focus-visible { outline: 2px solid var(--history-accent); outline-offset: 3px; }
      .icon { width:20px; height:20px; }
      .icon-button { display: inline-flex; align-items: center; justify-content: center;
        width: 36px; height: 36px; padding: 5px; flex-shrink: 0; border-radius: 10px;
        background: var(--secondary-background-color, #f0f4f4); }
      .navigation { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
      .views { display: flex; border-radius: 10px; padding: 3px; gap: 3px; background: var(--secondary-background-color, #f0f4f4); }
      .views button { min-height: 30px; border-radius: 8px; padding: 5px 12px; font-size: 12px; background: transparent; }
      .views button[aria-pressed="true"] { background: var(--card-background-color, white); color: var(--history-accent);
        font-weight: 650; box-shadow: 0 1px 5px #0000000a; }
      .today { background: transparent; color: var(--history-accent); font-size: 11px; min-height: 36px; padding: 4px; }
      .arrows { display: flex; gap: 4px; margin-left: auto; }
      .date-label { margin: 14px 0 8px; font-size: 12px; font-weight: 550; text-transform: capitalize; }
      .chart-shell { position: relative; }
      .chart { width: 100%; display: block; overflow: visible; touch-action: pan-y; }
      .grid { stroke: var(--divider-color, #e1e9eb); stroke-width: 1; }
      .vertical-grid { stroke: var(--divider-color, #e1e9eb); stroke-width: .5; stroke-dasharray: 2 4; }
      .axis { fill: var(--secondary-text-color, #71878c); font: 10px system-ui, sans-serif; }
      .future { fill: var(--secondary-background-color, #f0f4f4); opacity: .65; }
      .crosshair { stroke: var(--secondary-text-color, #71878c); stroke-width: .7; stroke-dasharray: 3 3; }
      .sample-dot { stroke: var(--card-background-color, white); stroke-width: 1; }
      .chart-empty { position: absolute; inset: 14px 10px 34px 42px; display: grid; place-items: center;
        text-align: center; font-size: 12px; color: var(--secondary-text-color, #71878c); padding: 16px; pointer-events: none; }
      .inspection { display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 4px;
        min-height: 30px; font-size: 11px; color: var(--secondary-text-color, #71878c); font-variant-numeric: tabular-nums; }
      .text-button { color: var(--history-accent); background: transparent; font-size: 10px; padding: 5px 0; min-height: 30px; }
      .timeline { width: 100%; margin: 0 0 10px; height: 20px; accent-color: var(--history-accent); cursor: crosshair; }
      .filters { border-top: 1px solid var(--divider-color, #e1e9eb); padding-top: 6px; }
      .filter-label { display: flex; align-items: center; justify-content: space-between; min-height: 28px;
        font-size: 9px; letter-spacing: 1px; color: var(--secondary-text-color, #71878c); font-weight: 650; }
      .unit { font-size: 11px; }
      .chips { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 8px; }
      .chips button { display: inline-flex; align-items: center; gap: 6px; padding: 7px 10px; min-height: 34px;
        background: var(--secondary-background-color, #f0f4f4); border-radius: 8px; font-size: 11px; }
      .chips button[aria-pressed="false"] { opacity: .4; }
      .zone-chip[aria-pressed="true"] { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--zone-color) 45%, transparent); }
      i { display: inline-block; flex-shrink: 0; width: 7px; height: 7px; border-radius: 50%; }
      .zone-chip i { background: var(--zone-color); }
      .metric-chips svg { width: 24px; height: 6px; }
      .readings-scroll { max-width: 100%; overflow-x: auto; margin-top: 14px; }
      table { width: 100%; border-collapse: collapse; font-variant-numeric: tabular-nums; font-size: 12px; }
      th, td { padding: 9px 5px; border-bottom: 1px solid var(--divider-color, #e1e9eb); text-align: right; white-space: nowrap; }
      th:first-child { text-align: left; }
      thead th { font-size: 9px; color: var(--secondary-text-color, #71878c); font-weight: 500; }
      tbody th { font-weight: 500; }
      tbody th i { margin-right: 7px; }
      td { font-weight: 600; }
      .footnote { color: var(--secondary-text-color, #71878c); font-size: 10px; line-height: 1.6; margin: 12px 0 0; }
      .notice, .error { font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; margin: 6px 0 10px; }
      .notice { color: var(--secondary-text-color, #71878c); }
      .error { color: var(--error-color, #ba3d33); }
      .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    `;
  }
}

customElements.define("heating-manager-temperature-history-view", TemperatureHistory);
export { TemperatureHistory };
