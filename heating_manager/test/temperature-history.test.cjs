const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../cards/temperature-history.js"), "utf8")
  .replace(/^import\s*\{[\s\S]*?\}\s*from\s*"[^"]+";\s*/, "")
  .replace(/^import .* from '\.\.\/web\/locale\.js'$/m, "")
  .replace(/^export \{ .* \};$/m, "");
const template = (strings, ...values) => ({ strings, values });
const now = Date.parse("2026-11-17T11:00:00Z");
let clock = now;
const context = {
  t: (source, ...values) => source.replace(/\{\{(\d+)\}\}/g, (_, index) => String(values[index])),
  language: "pl",
  localized: factory => factory,
  localizedTemplate: tag => tag,
  LitElement: class {
    connectedCallback() { this.isConnected = true; }
    disconnectedCallback() { this.isConnected = false; }
    requestUpdate() {}
    updated() {}
  },
  litHtml: template, litSvg: template, css: template,
  Date: class extends Date { static now() { return clock; } },
  ResizeObserver: class { observe() {} disconnect() { this.disconnected = true; } },
  window: { setInterval: () => 1, clearInterval() {} },
  customElements: { define() {} },
  console: { info() {} },
};
vm.runInNewContext(`${source}\nglobalThis.exports = {
  TemperatureHistory, normalizeConfig, calendarDate, shiftDate, midnight, calendarRange,
  reading, parseHistory, seriesPoints, valueAt, compactPoints, chartPath, zoneSources, sourceFor, METRICS: METRICS(),
};`, context);
const {
  TemperatureHistory, normalizeConfig, calendarDate, shiftDate, midnight, calendarRange,
  reading, parseHistory, seriesPoints, valueAt, compactPoints, chartPath, zoneSources, sourceFor, METRICS,
} = context.exports;
const clone = (value) => JSON.parse(JSON.stringify(value));
const state = (state, attributes = {}) => ({ state: String(state), attributes });
const timeZone = "Europe/Warsaw";
function sample(entity_id, time, value, attributes) {
  return { ...state(value, attributes), entity_id, last_updated: new Date(time).toISOString() };
}
function fixture() {
  const start = midnight("2026-11-17", timeZone);
  return [
    [
      sample("sensor.biuro", start - 1000, 20, { unit_of_measurement: "°C" }),
      sample("sensor.biuro", start + 3600000, 21, { unit_of_measurement: "°C" }),
    ],
    [
      sample("climate.biuro", start - 1000, "heat", { temperature: 22, current_temperature: 19 }),
      sample("climate.biuro", start + 3600000, "heat", { temperature: 23, current_temperature: 20 }),
    ],
    [sample("sensor.salon", start - 1000, 68, { unit_of_measurement: "°F" })],
    [sample("climate.salon", start - 1000, "heat", { temperature: 68, current_temperature: 69.8, temperature_unit: "°F" })],
  ];
}
function setup(callApi) {
  const card = new TemperatureHistory();
  card.setConfig({});
  card.isConnected = true;
  card.calls = [];
  card.hass = {
    config: { time_zone: timeZone, unit_system: { temperature: "°C" } },
    application: { helper: state("off", { heating: { zones: {
      biuro: { name: "Biuro", temperatureSensor: "sensor.biuro", climate: "climate.biuro" },
      salon: { name: "Salon", temperatureSensor: "sensor.salon", climate: "climate.salon" },
    } } }) },
    states: {
      "sensor.biuro": state(21.3, { unit_of_measurement: "°C" }),
      "climate.biuro": state("heat", { temperature: 23, current_temperature: 20.5 }),
      "sensor.salon": state(68, { unit_of_measurement: "°F" }),
      "climate.salon": state("heat", { temperature: 68, current_temperature: 69.8, temperature_unit: "°F" }),
    },
    callApi: callApi || (async (...args) => { card.calls.push(args); return fixture(); }),
  };
  return card;
}
function text(value) {
  if (value === undefined || value === null || value === false) return "";
  if (Array.isArray(value)) return value.map(text).join("");
  if (value.strings) return value.strings.reduce((output, part, index) => output + part + text(value.values[index]), "");
  return typeof value === "function" ? "" : String(value);
}
test.beforeEach(() => { clock = now; });

test("configuration validates explicit time zone and title", () => {
  assert.equal(normalizeConfig({ time_zone: "UTC", title: "Test" }).title, "Test");
  for (const invalid of [null, [],
    { title: 2 }, { time_zone: "" }, { time_zone: "Mars/Olympus" }]) {
    assert.throws(() => normalizeConfig(invalid));
  }
});

test("calendar dates use HA timezone rather than the browser day", () => {
  const time = Date.parse("2026-11-17T23:30:00Z");
  assert.equal(calendarDate(time, timeZone), "2026-11-18");
  assert.equal(calendarDate(time, "America/New_York"), "2026-11-17");
  assert.equal(shiftDate("2026-01-01", -1), "2025-12-31");
  assert.equal(shiftDate("2024-02-28", 1), "2024-02-29");
});

test("calendar day handles both DST transitions, including a half-hour timezone", () => {
  const spring = calendarRange("2026-03-29", "day", timeZone);
  const autumn = calendarRange("2026-10-25", "day", timeZone);
  assert.equal(spring.end - spring.start, 23 * 3600000);
  assert.equal(autumn.end - autumn.start, 25 * 3600000);
  assert.equal(new Date(spring.start).toISOString(), "2026-03-28T23:00:00.000Z");
  assert.equal(calendarRange("2026-10-04", "day", "Australia/Lord_Howe").end -
    calendarRange("2026-10-04", "day", "Australia/Lord_Howe").start, 23.5 * 3600000);
});

test("week is Monday through Sunday, not a rolling seven days, and honors DST", () => {
  const range = calendarRange("2026-10-25", "week", timeZone);
  assert.equal(range.date, "2026-10-19");
  assert.equal(range.next, "2026-10-26");
  assert.equal(range.end - range.start, 169 * 3600000);
  assert.equal(calendarRange("2026-11-16", "week", timeZone).date, "2026-11-16");
});

test("application context uses exact zone definitions", () => {
  const card = setup();
  assert.deepEqual(clone(card.zones.map(({ id, name, climate, temperatureSensor }) => ({ id, name, climate, temperatureSensor }))), [
    { id: "biuro", name: "Biuro", climate: "climate.biuro", temperatureSensor: "sensor.biuro" },
    { id: "salon", name: "Salon", climate: "climate.salon", temperatureSensor: "sensor.salon" },
  ]);
  assert.deepEqual(clone(zoneSources(card.zones)), ["climate.biuro", "climate.salon", "sensor.biuro", "sensor.salon"]);
  delete card.hass.application.helper.attributes.heating.zones.biuro.name;
  assert.equal(card.zones[0].name, "biuro");
  const context = card.hass.application.helper;
  delete card.hass.application.helper;
  assert.throws(() => card.zones, /niedostępny/);
  card.hass.application.helper = context;
  assert.equal(card.zones.length, 2);
});

test("all three metrics use their own source and convert Fahrenheit without room fallback", () => {
  const [room, target, regulator] = METRICS;
  assert.equal(reading(state(68, { unit_of_measurement: "°F" }), room, "°C"), 20);
  assert.equal(reading(state("heat", { temperature: 22, current_temperature: 19 }), target, "°C"), 22);
  assert.equal(reading(state("heat", { temperature: 22, current_temperature: 19 }), regulator, "°C"), 19);
  assert.equal(reading(state("off", { temperature: 68 }), target, "°F"), 20);
  assert.equal(reading(state("heat", { temperature: 68, temperature_unit: "°F" }), target, "°C"), 20);
  assert.equal(reading(state("heat", { temperature: 22 }), regulator, "°C"), null);
  assert.equal(reading(state(20), room, "°C"), null);
  assert.equal(reading(state("heat", { temperature: 20 }), target, undefined), null);
  assert.equal(reading(state("heat", { temperature: "20" }), target, "°C"), null);
  assert.equal(reading(state("unavailable", { temperature: 22 }), target, "°C"), null);
  for (const value of ["unknown", "unavailable", "", " ", "NaN", "Infinity"]) {
    assert.equal(reading(state(value, { unit_of_measurement: "°C" }), room, "°C"), null);
  }
  assert.equal(reading(state(0, { unit_of_measurement: "°C" }), room), 0);
  assert.equal(sourceFor({ climate: "climate.bad name" }, target), null);
  assert.deepEqual(clone(zoneSources([{ temperatureSensor: "climate.wrong", climate: "sensor.wrong" }])), []);
});

test("history parser sorts by last_updated, preserving climate attribute-only changes", () => {
  const start = Date.parse("2026-11-17T00:00:00Z");
  const group = [
    { ...sample("climate.a", start + 2000, "heat", { temperature: 24 }), last_changed: new Date(start).toISOString() },
    sample("climate.a", start, "heat", { temperature: 20 }),
    sample("climate.a", start + 1000, "heat", { temperature: 22 }),
  ];
  const result = parseHistory([group], ["climate.a"]);
  assert.deepEqual(clone(result["climate.a"].map((item) => item.time)), [start, start + 1000, start + 2000]);
  const points = seriesPoints(result["climate.a"], METRICS[1], "°C", start, start + 3000);
  assert.deepEqual(clone(points.map((point) => point.value)), [20, 22, 24]);
  assert.equal(valueAt(points, start + 1500), 22);
});

test("history validates malformed responses and ignores unrelated entities", () => {
  for (const invalid of [null, {}, [null], [1]]) assert.throws(() => parseHistory(invalid, []), /odpowiedź/);
  assert.throws(() => parseHistory([[{ entity_id: "sensor.a", last_updated: "bad" }]], ["sensor.a"]), /czas/);
  assert.deepEqual(clone(parseHistory([[sample("sensor.other", now, 22, {})]], ["sensor.a"])), { "sensor.a": [] });
  assert.deepEqual(clone(parseHistory([], ["sensor.a"])), { "sensor.a": [] });
});

test("state before midnight seeds chart but missing initial values and outages remain real gaps", () => {
  const start = now - 10000;
  const entries = parseHistory([[
    sample("sensor.a", start - 1000, 20, { unit_of_measurement: "°C" }),
    sample("sensor.a", start + 1000, "unavailable", {}),
    sample("sensor.a", start + 2000, 21, { unit_of_measurement: "°C" }),
    sample("sensor.a", now + 1000, 99, { unit_of_measurement: "°C" }),
  ]], ["sensor.a"])["sensor.a"];
  const points = seriesPoints(entries, METRICS[0], "°C", start, now);
  assert.equal(valueAt(points, start), 20);
  assert.equal(valueAt(points, start + 1500), null);
  assert.equal(valueAt(points, start + 2500), 21);
  assert.equal(points.some((point) => point.value === 99), false);
  const noInitial = seriesPoints(entries.slice(2), METRICS[0], "°C", start, now);
  assert.equal(valueAt(noInitial, start), null);
  assert.equal(valueAt(noInitial, start + 2000), 21);
  assert.equal(valueAt([], now), null);
});

test("step paths do not bridge unknown segments or interpolate future targets", () => {
  const points = [
    { time: 0, value: 20 }, { time: 10, value: null }, { time: 20, value: 22 }, { time: 30, value: 21 },
  ];
  const result = chartPath(points, 0, 40, (x) => x, (y) => y, 100);
  assert.equal(result, "M0.00,20.00H10.00M20.00,22.00H30.00V21.00H40.00");
  assert.ok(!result.includes("L"));
  assert.equal(chartPath([{ time: 0, value: null }], 0, 40, (x) => x, (y) => y, 100), "");
});

test("chart and legend use matching thin strokes, distinct patterns and non-scaling series", async () => {
  const card = setup();
  await card.refreshHistory();
  card.cursor = card.range.start;
  const parts = (value) => Array.isArray(value) ? value.flatMap(parts) :
    value?.strings ? [value, ...value.values.flatMap(parts)] : [];
  const output = parts(card.render());
  const paths = output.filter((part) => part.strings.join("").includes('vector-effect="non-scaling-stroke"'));
  assert.equal(paths.length, 6);
  for (const [index, path] of paths.entries()) {
    const metric = METRICS[index % METRICS.length];
    assert.ok(metric.width >= 1 && metric.width <= 1.25);
    assert.ok(path.values.includes(metric.width));
    assert.ok(path.values.includes(metric.dash));
  }
  assert.equal(new Set(METRICS.map((metric) => metric.dash)).size, 3);
  const legend = output.filter((part) => part.strings.join("").includes('viewBox="0 0 24 6"'));
  assert.equal(legend.length, 3);
  legend.forEach((part, index) => {
    assert.ok(part.values.includes(METRICS[index].width));
    assert.ok(part.values.includes(METRICS[index].dash));
  });
  assert.match(text(card.render()), /r="2.4"/);
});

test("chart compaction preserves extrema, outage boundaries and temporal ordering", () => {
  const points = Array.from({ length: 10000 }, (_, time) => ({ time, value: time === 300 ? -10 : time === 500 ? 80 : 20 }));
  points[2000].value = null;
  points[2001].value = 22;
  const compact = compactPoints(points, 0, 10000, 50);
  for (const point of [points[0], points[300], points[500], points[2000], points[2001], points[9999]]) {
    assert.ok(compact.includes(point), JSON.stringify(point));
  }
  assert.ok(compact.length < 220);
  assert.ok(compact.every((point, index) => index === 0 || point.time > compact[index - 1].time));
});

test("history fetches all context sources once with attributes and only through current time", async () => {
  const card = setup();
  await card.refreshHistory();
  assert.equal(card.calls.length, 1);
  const [method, path] = card.calls[0];
  assert.equal(method, "GET");
  const url = new URL(path, "http://ha/api/");
  assert.deepEqual(url.searchParams.get("filter_entity_id").split(","), ["climate.biuro", "climate.salon", "sensor.biuro", "sensor.salon"]);
  assert.equal(url.searchParams.get("significant_changes_only"), "0");
  assert.equal(url.searchParams.has("minimal_response"), false);
  assert.equal(Date.parse(decodeURIComponent(url.pathname.split("/").pop())), card.range.start);
  assert.equal(Date.parse(url.searchParams.get("end_time")), now);
  assert.equal(card.history.end, now);
  assert.equal(card.error, "");
  assert.equal(card.loading, false);
  const series = card.makeSeries(card.zones, card.range);
  assert.equal(series.length, 6);
  assert.equal(valueAt(series.find((line) => line.zone.id === "biuro" && line.metric.key === "target").points, now), 23);
});

test("filters toggle zones and metrics under chart without refetching or changing other filters", async () => {
  const card = setup();
  await card.refreshHistory();
  const salonColor = card.makeSeries(card.zones, card.range).find((line) => line.zone.id === "salon").color;
  const cachedPoints = card.makeSeries(card.zones, card.range).find((line) => line.zone.id === "salon").points;
  card.toggleZone("biuro");
  card.toggleMetric("regulator");
  assert.deepEqual(clone(card.makeSeries(card.zones, card.range).map((line) => [line.zone.id, line.metric.key])),
    [["salon", "room"], ["salon", "target"]]);
  assert.equal(card.makeSeries(card.zones, card.range)[0].color, salonColor);
  assert.equal(card.makeSeries(card.zones, card.range)[0].points, cachedPoints);
  assert.notEqual(card.colorFor("biuro"), card.colorFor("salon"));
  await card.refreshHistory();
  assert.equal(card.calls.length, 1);
  card.toggleZone("salon");
  assert.equal(card.makeSeries(card.zones, card.range).length, 0);
  assert.match(text(card.render()), /Wybierz strefy i wartości/);
  card.toggleZone("salon");
  card.toggleMetric("regulator");
  assert.equal(card.makeSeries(card.zones, card.range).length, 3);
});

test("bulk zone button switches action and label for all, partial and empty selection without refetching", async () => {
  const card = setup();
  await card.refreshHistory();
  card.toggleMetric("regulator");
  card.hiddenZones.add("removed-zone");
  assert.equal(card.allZonesVisible, true);
  assert.match(text(card.render()), /Ukryj wszystkie/);
  card.toggleAllZones();
  assert.equal(card.allZonesVisible, false);
  assert.equal(card.makeSeries(card.zones, card.range).length, 0);
  assert.match(text(card.render()), /Pokaż wszystkie/);
  card.toggleAllZones();
  assert.equal(card.allZonesVisible, true);
  assert.equal(card.hiddenZones.size, 0);
  card.toggleZone("biuro");
  assert.equal(card.allZonesVisible, false);
  assert.match(text(card.render()), /Pokaż wszystkie/);
  card.toggleAllZones();
  assert.equal(card.allZonesVisible, true);
  assert.equal(card.hiddenMetrics.has("regulator"), true);
  await card.refreshHistory();
  assert.equal(card.calls.length, 1);
  card.hass.application.helper.attributes.heating.zones = {};
  assert.equal(card.allZonesVisible, false);
  assert.doesNotThrow(() => card.toggleAllZones());
});

test("refresh throttles HA updates, supports force refresh and polls again after five minutes", async () => {
  const card = setup();
  await card.refreshHistory();
  await card.refreshHistory();
  assert.equal(card.calls.length, 1);
  await card.refreshHistory(true);
  assert.equal(card.calls.length, 2);
  clock += 300001;
  await card.refreshHistory();
  assert.equal(card.calls.length, 3);
});

test("calendar navigation rejects future periods and shifts by one day or calendar week", async () => {
  const card = setup();
  assert.equal(card.range.date, "2026-11-17");
  card.navigate(1);
  assert.equal(card.selectedDate, null);
  card.navigate(-1);
  assert.equal(card.range.date, "2026-11-16");
  card.navigate(1);
  assert.equal(card.range.date, "2026-11-17");
  card.today();
  card.setView("week");
  assert.equal(card.range.date, "2026-11-16");
  card.navigate(-1);
  assert.equal(card.range.date, "2026-11-09");
  card.navigate(1);
  assert.equal(card.range.date, "2026-11-16");
  card.navigate(1);
  assert.equal(card.range.date, "2026-11-16");
  await card.refreshHistory();
  assert.equal(card.history.start, midnight("2026-11-16", timeZone));
  card.navigate(-1);
  await card.refreshHistory();
  assert.equal(card.history.end, midnight("2026-11-16", timeZone) - 1);
  card.today();
  assert.equal(card.range.date, "2026-11-16");
});

test("current day rolls over automatically but selected past day remains fixed", async () => {
  const card = setup();
  await card.refreshHistory();
  clock = Date.parse("2026-11-17T23:05:00Z");
  await card.refreshHistory();
  assert.equal(card.range.date, "2026-11-18");
  assert.equal(card.history.start, midnight("2026-11-18", timeZone));
  card.navigate(-1);
  await card.refreshHistory();
  clock += 86400000;
  await card.refreshHistory();
  assert.equal(card.range.date, "2026-11-17");
});

test("changed context invalidates cached history and fetches new entities, ignoring obsolete requests", async () => {
  const pending = [];
  const card = setup(() => new Promise((resolve) => pending.push(resolve)));
  const first = card.refreshHistory();
  assert.equal(card.loading, true);
  card.hass.application.helper.attributes.heating.zones.biuro.temperatureSensor = "sensor.new";
  const second = card.refreshHistory();
  pending[1]([]);
  await second;
  assert.ok(Object.hasOwn(card.history.byId, "sensor.new"));
  pending[0](fixture());
  await first;
  assert.ok(Object.hasOwn(card.history.byId, "sensor.new"));
  assert.ok(!Object.hasOwn(card.history.byId, "sensor.biuro"));
});

test("navigation invalidates pending requests; disconnect and broken context discard in-flight data", async () => {
  const pending = [];
  const card = setup(() => new Promise((resolve) => pending.push(resolve)));
  const first = card.refreshHistory();
  card.navigate(-1);
  const second = card.refreshHistory();
  pending[0](fixture());
  await first;
  assert.equal(card.history, null);
  assert.equal(card.loading, true);
  card.disconnectedCallback();
  pending[1](fixture());
  await second;
  assert.equal(card.history, null);
  assert.equal(card.loading, false);
  card.isConnected = true;
  const third = card.refreshHistory();
  card.hass.application.helper.state = "unavailable";
  await card.refreshHistory();
  pending[2](fixture());
  await third;
  assert.equal(card.history, null);
  assert.match(card.error, /niedostępny/);
});

test("failures surface explicitly, clear stale graphs and can be retried", async () => {
  const card = setup();
  await card.refreshHistory();
  card.hass.callApi = async () => { throw new Error("Recorder: forbidden"); };
  await card.refreshHistory(true);
  assert.equal(card.history, null);
  assert.equal(card.loading, false);
  assert.match(text(card.render()), /role="alert".*Recorder: forbidden/s);
  card.hass.callApi = async () => fixture();
  await card.refreshHistory(true);
  assert.ok(card.history);
  assert.equal(card.error, "");
});

test("malformed context and missing timezone give visible errors; empty history is not fabricated", async () => {
  const card = setup(async () => []);
  await card.refreshHistory();
  assert.match(text(card.render()), /Brak odczytów w tym okresie/);
  assert.equal(card.makeSeries(card.zones, card.range).every((line) => valueAt(line.points, now) === null), true);
  for (const bad of [null, [], { bad: null }]) {
    card.hass.application.helper.attributes.heating.zones = bad;
    await card.refreshHistory();
    assert.ok(card.error);
    assert.match(text(card.render()), /role="alert"/);
  }
  card.hass.application.helper.attributes.heating.zones = {};
  await card.refreshHistory();
  assert.match(card.error, /Brak poprawnych encji/);
  delete card.hass.config.time_zone;
  await card.refreshHistory();
  assert.match(card.error, /strefy czasowej/);
  card.setConfig({ time_zone: "UTC" });
  assert.equal(card.timeZone, "UTC");
});

test("live readings and inspected history are distinct; absent room sensor never falls back to regulator", async () => {
  const card = setup();
  await card.refreshHistory();
  let output = text(card.render());
  assert.match(output, /Teraz · bieżące stany HA/);
  assert.ok(output.includes("21,3°"));
  assert.ok(output.includes("20,5°"));
  card.cursor = card.range.start;
  output = text(card.render());
  assert.ok(output.includes("20,0°"));
  assert.ok(output.includes("19,0°"));
  assert.ok(!output.includes("21,3°"));
  assert.ok(!output.includes("20,5°"));
  card.cursor = null;
  delete card.hass.states["sensor.biuro"];
  output = text(card.render());
  assert.ok(!output.includes("21,3°"));
  assert.ok(output.includes("20,5°"));
  assert.ok(output.includes("—"));
});

test("pointer inspection clamps to plot and fetched present; historical selection does not reach future", async () => {
  const card = setup();
  await card.refreshHistory();
  const event = (clientX) => ({ clientX, currentTarget: { getBoundingClientRect: () => ({ left: 0, width: 600 }) } });
  card.pickTime(event(-500), card.range);
  assert.equal(card.cursor, card.range.start);
  card.pickTime(event(99999), card.range);
  assert.equal(card.cursor, now);
  clock += 120000;
  card.pickTime(event(99999), card.range);
  assert.equal(card.cursor, now, "Must not inspect unfetched time after the last history refresh");
  card.navigate(-1);
  card.pickTime(event(99999), card.range);
  assert.equal(card.cursor, card.range.end - 1);
});

test("cached series update names and readings after a refresh without losing color consistency", async () => {
  const card = setup();
  await card.refreshHistory();
  const first = card.makeSeries(card.zones, card.range);
  card.hass.application.helper.attributes.heating.zones.biuro.name = "Gabinet";
  const renamed = card.makeSeries(card.zones, card.range);
  assert.equal(renamed[0].zone.name, "Gabinet");
  assert.equal(renamed[0].color, first[0].color);
  card.hass.callApi = async () => [[sample("sensor.biuro", card.range.start - 1000, 17, { unit_of_measurement: "°C" })]];
  await card.refreshHistory(true);
  assert.equal(valueAt(card.makeSeries(card.zones, card.range)[0].points, now), 17);
});

test("same wall-clock time in fall DST has two independent samples and distinct offsets", () => {
  const card = setup();
  const first = Date.parse("2026-10-25T00:30:00Z");
  const second = Date.parse("2026-10-25T01:30:00Z");
  const points = [{ time: first, value: 20 }, { time: second, value: 21 }];
  assert.equal(valueAt(points, first), 20);
  assert.equal(valueAt(points, second), 21);
  const options = { hour: "2-digit", minute: "2-digit", timeZoneName: "shortOffset" };
  assert.notEqual(card.formatTime(first, options), card.formatTime(second, options));
});

test("lifecycle disconnects observer and reconnect allows a fresh fetch with responsive sizing", async () => {
  const card = setup();
  await card.refreshHistory();
  card.connectedCallback();
  card.disconnectedCallback();
  assert.equal(card._resize.disconnected, true);
  await card.refreshHistory();
  assert.equal(card.calls.length, 1);
  card.connectedCallback();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(card.calls.length, 2);
  assert.equal(card.getGridOptions().rows, "auto");
  assert.equal(card.getGridOptions().columns, "full");
  assert.equal(card.getGridOptions().min_columns, 6);
  assert.equal(card.getGridOptions().max_columns, undefined);
  assert.equal(card.getCardSize(), 7);
});

test("desktop layout preserves explicit HA width and adapts chart resolution to a wide section", () => {
  const card = setup();
  card.setConfig({ grid_options: { columns: 24, rows: "auto" } });
  assert.equal(card.config.grid_options.columns, 24);
  assert.equal(card.getGridOptions().columns, "full");
  const OriginalObserver = context.ResizeObserver;
  let resize;
  context.ResizeObserver = class {
    constructor(callback) { resize = callback; }
    observe() {}
    disconnect() {}
  };
  try {
    card.isConnected = false;
    card.connectedCallback();
    resize([{ contentRect: { width: 1200 } }]);
    assert.equal(card._chartWidth, 1168);
    resize([{ contentRect: { width: 350 } }]);
    assert.equal(card._chartWidth, 318);
    card.disconnectedCallback();
  } finally {
    context.ResizeObserver = OriginalObserver;
  }
});

test("collapse hides body, preserves selections and cached history, and pauses polling until expanded", async () => {
  const card = setup();
  await card.refreshHistory();
  card.toggleZone("biuro");
  card.toggleMetric("regulator");
  card.cursor = card.range.start;
  const history = card.history;
  const cursor = card.cursor;
  assert.equal(card.collapsed, false);
  assert.match(text(card.renderHeader()), /aria-expanded="true"/);
  card.toggleCollapsed();
  assert.equal(card.getCardSize(), 1);
  const collapsed = text(card.render());
  assert.match(collapsed, /Rozwiń widget/);
  assert.match(collapsed, /aria-expanded="false"/);
  assert.ok(!collapsed.includes('class="chart"'));
  assert.ok(!collapsed.includes("Widoczne strefy"));
  assert.ok(!collapsed.includes("Odśwież historię"));
  await card.refreshHistory(true);
  assert.equal(card.calls.length, 1);
  card.toggleCollapsed();
  assert.equal(card.getCardSize(), 7);
  assert.equal(card.history, history);
  assert.equal(card.cursor, cursor);
  assert.ok(card.hiddenZones.has("biuro"));
  assert.ok(card.hiddenMetrics.has("regulator"));
  assert.equal(card.calls.length, 1);
  assert.match(text(card.render()), /Zwiń widget/);
  card.selectedDate = "2026-11-16";
  await card.refreshHistory();
  card.toggleCollapsed();
  clock += 300001;
  await card.refreshHistory();
  const calls = card.calls.length;
  card.toggleCollapsed();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(card.calls.length, calls + 1);
  assert.equal(card.selectedDate, "2026-11-16");
});

test("collapse invalidates in-flight history and expands safely even with unavailable context", async () => {
  const pending = [];
  const card = setup(() => new Promise((resolve) => pending.push(resolve)));
  const first = card.refreshHistory();
  card.toggleCollapsed();
  assert.equal(card.loading, false);
  pending[0](fixture());
  await first;
  assert.equal(card.history, null);
  card.toggleCollapsed();
  assert.equal(card.loading, true);
  pending[1](fixture());
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(card.history);
  delete card.hass.application.helper;
  assert.match(text(card.render()), /Zwiń widget/);
  card.toggleCollapsed();
  assert.match(text(card.render()), /Rozwiń widget/);
  card.toggleCollapsed();
  assert.match(text(card.render()), /niedostępny/);
  assert.match(text(card.render()), /Zwiń widget/);
});
