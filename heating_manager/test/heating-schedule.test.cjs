const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "../cards/heating-schedule.js"), "utf8")
  .replace(/^import\s*\{[\s\S]*?\}\s*from\s*"[^"]+";\s*/, "")
  .replace(/^import .* from '\.\.\/web\/locale\.js'$/m, "")
  .replace(/^export \{ .* \};$/m, "");
const context = {
  t: (source, ...values) => source.replace(/\{\{(\d+)\}\}/g, (_, index) => String(values[index])),
  language: "pl",
  localized: factory => factory,
  localizedTemplate: tag => tag,
  LitElement: class { requestUpdate() {} },
  litHtml: (strings, ...values) => ({ strings, values }),
  litSvg: (strings, ...values) => ({ strings, values }),
  css: (strings) => strings,
  customElements: { define() {} },
  window: {},
};
vm.runInNewContext(`${source}\nglobalThis.exports = { HeatingSchedule, validSchedule, sameSchedule, periods, timeLabel, temperature, localTime, historyDays, historySamples, colorFor, pointsFromValues, valuesFromPoints, expandTemplatePeriods, reportedTarget, validDay, modeProjection, deltaLabel, comparisonPeriods, comparisonLabel, redundantPoint, estimateTemperatureRates, analyzeTemperatureSchedule, durationLabel, zoneStatistics, centralHistoryData, centralModeStatistics };`, context);
const { HeatingSchedule, validSchedule, sameSchedule, periods, timeLabel, temperature, localTime, historyDays, historySamples, colorFor, pointsFromValues, valuesFromPoints, expandTemplatePeriods, reportedTarget, validDay, modeProjection, deltaLabel, comparisonPeriods, comparisonLabel, redundantPoint, estimateTemperatureRates, analyzeTemperatureSchedule, durationLabel } = context.exports;
const { zoneStatistics, centralHistoryData, centralModeStatistics } = context.exports;

const clone = (value) => JSON.parse(JSON.stringify(value));

const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const schedule = () => Object.fromEntries(
  ["biuro", "salon"].map(zone => [zone, Object.fromEntries(days.map(day => [day, Array(96).fill(20)]))]),
);

function centralFixture() {
  const start = Date.parse("2026-10-25T00:00:00Z");
  const state = (entity_id, minute, value, unit) => ({
    entity_id, last_updated: new Date(start + minute * 60000).toISOString(), state: value,
    attributes: { unit_of_measurement: unit },
  });
  const zones = [
    { temperatureSensor: "sensor.a", valve: { entity: "sensor.valve_a", kind: "position" } },
    { temperatureSensor: "sensor.b", valve: { entity: "sensor.valve_b", kind: "heating_demand" } },
  ];
  const groups = [
    [state("sensor.a", -10, "20", "°C"), state("sensor.a", 30, "17", "°C")],
    [state("sensor.b", -10, "75.2", "°F"), state("sensor.b", 30, "66.2", "°F")],
    [state("sensor.valve_a", -10, "50", "%"), state("sensor.valve_a", 30, "0", "%")],
    [state("sensor.valve_b", -10, "100", "%"), state("sensor.valve_b", 30, "20", "%")],
    [state("sensor.outdoor", -10, "41", "°F")],
    [state("input_select.mode", -10, "schedule"), state("input_select.mode", 30, "vacation")],
  ];
  return { start, end: start + 3600000, zones, groups };
}

test("central history aggregates all zones, demand and weather chronologically across DST", () => {
  const { groups, zones, start, end } = centralFixture();
  const data = centralHistoryData(groups, zones, "sensor.outdoor", "input_select.mode", start, end);
  assert.deepEqual(clone(data.samples.map((sample) => sample.time)), [0, 15, 30, 45].map((minute) => start + minute * 60000));
  assert.ok(Math.abs(data.samples[0].mean - 22) < 1e-8);
  assert.ok(Math.abs(data.samples[0].min - 20) < 1e-8);
  assert.ok(Math.abs(data.samples[0].max - 24) < 1e-8);
  assert.equal(data.samples[0].demand, 150);
  assert.equal(data.samples[0].outdoor, 5);
  const rows = centralModeStatistics(data);
  assert.equal(rows.length, 2);
  assert.ok(Math.abs(rows[1].mean - 18) < 1e-8);
  assert.ok(Math.abs(rows[1].max - rows[0].max + 5) < 1e-8);
  assert.equal(rows[1].demand, 20);
  assert.equal(rows[1].temperatureDuration, 1800000);
});

test("central statistics preserve missing readings instead of substituting zero or fewer zones", () => {
  const { groups, zones, start, end } = centralFixture();
  groups[1].push({ entity_id: "sensor.b", state: "unavailable", last_updated: new Date(start + 15 * 60000).toISOString() });
  groups[3][0].attributes.unit_of_measurement = "";
  const data = centralHistoryData(groups, zones, null, "input_select.missing", start, end);
  assert.equal(data.samples[1].mean, null);
  assert.equal(data.samples[1].min, null);
  assert.equal(data.samples[0].demand, null);
  assert.equal(data.samples[0].outdoor, null);
  assert.equal(data.modes[0].mode, null);
  const [row] = centralModeStatistics(data);
  assert.equal(row.temperatureDuration, 2700000);
  assert.equal(row.demandDuration, 1800000);
  assert.equal(row.outdoorDuration, 0);
  assert.equal(zoneStatistics([0, null, 20]).mean, 10);
  assert.equal(zoneStatistics([null]).mean, null);
});

test("central mode comparisons weight exact transition times and partial last samples", () => {
  const { groups, zones, start } = centralFixture();
  groups[5][1].last_updated = new Date(start + 10 * 60000).toISOString();
  const data = centralHistoryData(groups, zones, "sensor.outdoor", "input_select.mode", start, start + 35 * 60000);
  const rows = centralModeStatistics(data);
  assert.equal(rows[0].duration, 10 * 60000);
  assert.equal(rows[1].duration, 25 * 60000);
  assert.ok(Math.abs(rows[1].mean - (22 * 20 + 18 * 5) / 25) < 1e-8);
  assert.equal(data.samples[2].end, start + 35 * 60000);
});

test("mode extrema use timestamps of observations, not preceding-mode samples overlapping a transition", () => {
  const { groups, zones, start, end } = centralFixture();
  groups[5][1].last_updated = new Date(start + 10 * 60000).toISOString();
  for (const group of groups.slice(0, 2)) group[1].last_updated = new Date(start + 15 * 60000).toISOString();
  const data = centralHistoryData(groups, zones, "sensor.outdoor", "input_select.mode", start, end);
  const [scheduleRow, vacationRow] = centralModeStatistics(data);
  assert.ok(Math.abs(scheduleRow.max - 24) < 1e-8);
  assert.ok(Math.abs(vacationRow.max - 19) < 1e-8);
  assert.ok(Math.abs(vacationRow.mean - (22 * 5 + 18 * 45) / 50) < 1e-8);
});

test("validates every zone, day and quarter without coercion", () => {
  const good = schedule();
  assert.equal(validSchedule(good), true);
  for (const bad of [null, {}, { biuro: {} }]) assert.equal(validSchedule(bad), false);
  for (const value of ["20", null, Infinity, NaN]) {
    const bad = schedule();
    bad.salon.sun[95] = value;
    assert.equal(validSchedule(bad), false);
  }
  const sparse = schedule();
  delete sparse.biuro.mon[0];
  assert.equal(validSchedule(sparse), false);
  const short = schedule();
  short.biuro.mon.pop();
  assert.equal(validSchedule(short), false);
  const reordered = { salon: clone(good.salon), biuro: Object.fromEntries(days.slice().reverse().map((day) => [day, good.biuro[day]])) };
  assert.equal(sameSchedule(good, reordered), true);
});

test("estimates separate heating and cooling rates from hourly sensor history", () => {
  const rising = Array.from({ length: 96 }, (_, index) => 20 + Math.min(index, 40) * 0.1);
  const falling = Array.from({ length: 96 }, (_, index) => 24 - Math.min(index, 40) * 0.1);
  const rates = estimateTemperatureRates({ mon: rising, tue: falling });
  assert.ok(Math.abs(rates.heating - 0.4) < 1e-8);
  assert.ok(Math.abs(rates.cooling - 0.4) < 1e-8);
  assert.ok(rates.heatingSamples >= 3);
  assert.ok(rates.coolingSamples >= 3);
  assert.equal(estimateTemperatureRates({ mon: Array(96).fill(20) }).heating, null);
});

test("ramp analysis smooths heating and cooling with intermediate targets and is idempotent", () => {
  const values = Array(96).fill(20);
  values.fill(22, 24, 48);
  const analysis = analyzeTemperatureSchedule(values, 20, { heating: 1, cooling: 1 });
  assert.deepEqual(clone(analysis.transitions.map(({ index, points }) => ({ index, points }))), [
    { index: 24, points: [{ start: 20, value: 21 }] },
    { index: 48, points: [{ start: 44, value: 21 }] },
  ]);
  assert.equal(analysis.forecast[24], 20);
  assert.equal(analysis.recommendedValues[24], 22);
  assert.equal(analysis.recommendedValues[48], 20);
  assert.equal(analyzeTemperatureSchedule(analysis.recommendedValues, 20, { heating: 1, cooling: 1 }).transitions.length, 0);
  assert.equal(durationLabel(135), "2 godz. 15 min");
  const elements = (value) => Array.isArray(value) ? value.flatMap(elements) :
    value && value.strings ? [value, ...value.values.flatMap(elements)] : [];
  const chart = elements(new HeatingSchedule().renderChart(values, "mon", {
    compact: true, rampAnalysis: analysis,
  }));
  assert.ok(chart.some((element) => element.strings.join("").includes('class="ramp-forecast"')));
  assert.ok(chart.some((element) => element.strings.join("").includes('class="ramp-recommended-forecast"')));
  assert.ok(chart.some((element) => element.strings.join("").includes("ramp-recommendation-point")));
});

test("17 to 19 at 05:45 inserts 18 at 04:45 without duplicating 19", () => {
  const values = Array(96).fill(17);
  values.fill(19, 23);
  const rates = { heating: 1, cooling: 0.5 };
  const analysis = analyzeTemperatureSchedule(values, 17, rates);
  assert.deepEqual(clone(analysis.transitions[0].points), [{ start: 19, value: 18 }]);
  const points = pointsFromValues(analysis.recommendedValues);
  assert.deepEqual(clone(points), [
    { start: 0, value: "17" }, { start: 19, value: "18" }, { start: 23, value: "19" },
  ]);
  assert.deepEqual(clone(analyzeTemperatureSchedule(analysis.recommendedValues, 17, rates).recommendedValues),
    clone(analysis.recommendedValues));
});

test("unrealistic plans are limited to observed rates and stabilize after one application", () => {
  const rates = { heating: 1, cooling: 0.5 };
  const values = Array.from({ length: 96 }, (_, index) => index % 2 ? 30 : 17);
  const result = analyzeTemperatureSchedule(values, 17, rates);
  assert.ok(result.transitions.some((transition) => !transition.reachable));
  const points = pointsFromValues(result.recommendedValues);
  assert.ok(points.length < 5);
  for (let index = 1; index < points.length; index++) {
    const change = Number(points[index].value) - Number(points[index - 1].value);
    const rate = change > 0 ? rates.heating : rates.cooling;
    assert.ok(Math.abs(change) <= rate * (points[index].start - points[index - 1].start) / 4 + 1e-8);
  }
  assert.equal(analyzeTemperatureSchedule(result.recommendedValues, 17, rates).transitions.length, 0);
});

test("smoothing respects rate limits and converges across fractional rates and weekly plans", () => {
  for (const rate of [0.3, 0.7, 1, 2.3]) {
    const rates = { heating: rate, cooling: rate / 2 };
    const day = Array(96).fill(17);
    day.fill(23, 3, 12);
    day.fill(18, 12, 23);
    day.fill(21, 23, 60);
    const values = Array.from({ length: 7 }, () => day).flat();
    const result = analyzeTemperatureSchedule(values, 17, rates);
    const second = analyzeTemperatureSchedule(result.recommendedValues, 17, rates);
    assert.deepEqual(clone(second.recommendedValues), clone(result.recommendedValues));
    assert.equal(second.transitions.length, 0);
    const points = pointsFromValues(result.recommendedValues);
    for (let index = 1; index < points.length; index++) {
      const difference = Number(points[index].value) - Number(points[index - 1].value);
      const limit = difference > 0 ? rates.heating : rates.cooling;
      assert.ok(Math.abs(difference) <= limit * (points[index].start - points[index - 1].start) / 4 + 1e-8);
    }
  }
});

test("uses quarter boundaries and does not display missing temperatures as zero", () => {
  assert.equal(timeLabel(0), "00:00");
  assert.equal(timeLabel(38), "09:30");
  assert.equal(timeLabel(96), "24:00");
  assert.equal(temperature(null, "°C"), "Nieznana");
  assert.equal(temperature(0, "°C"), "0 °C");
  assert.equal(JSON.stringify(periods([20, 20, 21])), JSON.stringify([
    { start: 0, end: 2, temperature: 20 },
    { start: 2, end: 3, temperature: 21 },
  ]));
});

test("history uses latest local weekdays, handles missing data, Fahrenheit and DST", () => {
  const dates = historyDays("Europe/Warsaw", new Date("2026-10-25T10:00:00Z"));
  assert.equal(dates.sun, "2026-10-25");
  assert.equal(dates.mon, "2026-10-19");
  const states = [
    { state: "heat", last_updated: "2026-10-24T21:59:00Z", attributes: { current_temperature: 68, temperature_unit: "°F" } },
    { state: "unavailable", last_updated: "2026-10-25T00:15:00Z", attributes: { current_temperature: 68, temperature_unit: "°F" } },
    { state: "heat", last_updated: "2026-10-25T01:00:00Z", attributes: { current_temperature: 21, temperature_unit: "°C" } },
  ];
  const result = historySamples(states, "Europe/Warsaw", dates, "°C",
    Date.parse("2026-10-24T22:00:00Z"), Date.parse("2026-10-25T01:30:00Z"));
  assert.equal(result.sun[0], 20);
  assert.equal(result.sun[8], 21);
  assert.equal(result.sun[9], 21);
  assert.equal(result.sun[10], 21);
  assert.equal(result.sun[11], null);
  assert.equal(result.mon[0], null);
  const missingUnit = historySamples([states[0]], "Europe/Warsaw", dates, "",
    Date.parse("2026-10-24T22:00:00Z"), Date.parse("2026-10-24T22:00:00Z"));
  assert.equal(missingUnit.sun[0], 20);
  const unknown = historySamples([{ state: "heat", last_updated: states[0].last_updated, attributes: { current_temperature: 20 } }],
    "Europe/Warsaw", dates, "", Date.parse("2026-10-24T22:00:00Z"), Date.parse("2026-10-24T22:00:00Z"));
  assert.equal(unknown.sun[0], null);
});

test("climate setpoint history reads temperature attributes and converts units", () => {
  const dates = { sun: "2026-10-25" };
  const start = Date.parse("2026-10-25T00:00:00Z");
  const states = [
    { state: "heat", last_updated: "2026-10-25T00:00:00Z", attributes: { temperature: 68, temperature_unit: "°F" } },
    { state: "heat", last_updated: "2026-10-25T00:15:00Z", attributes: { temperature: 21, temperature_unit: "°C" } },
    { state: "unavailable", last_updated: "2026-10-25T00:30:00Z", attributes: { temperature: 25, temperature_unit: "°C" } },
  ];
  const result = historySamples(states, "UTC", dates, "°C", start, start + 45 * 60000, false, "temperature");
  assert.deepEqual(Array.from(result.sun.slice(0, 4)), [20, 21, null, null]);
});

test("sensor history uses numeric states, its own units and gaps without thermostat fallback", () => {
  const dates = historyDays("UTC", new Date("2026-10-25T02:00:00Z"));
  const states = [
    { state: "68", last_updated: "2026-10-25T00:00:00Z", attributes: { unit_of_measurement: "°F" } },
    { state: "unknown", last_updated: "2026-10-25T00:15:00Z", attributes: { unit_of_measurement: "°F" } },
    { state: "  ", last_updated: "2026-10-25T00:30:00Z", attributes: { unit_of_measurement: "°C" } },
    { state: "21.5", last_updated: "2026-10-25T00:45:00Z", attributes: { unit_of_measurement: "°C" } },
    { state: "22", last_updated: "2026-10-25T01:00:00Z", attributes: {} },
  ];
  const result = historySamples(states, "UTC", dates, "", Date.parse("2026-10-25T00:00:00Z"), Date.parse("2026-10-25T01:00:00Z"), true);
  assert.deepEqual(Array.from(result.sun.slice(0, 5)), [20, null, null, 21.5, null]);
});

test("handles thermostat constraints and unit conversion without inventing limits", () => {
  const card = new HeatingSchedule();
  const climate = { state: "heat", attributes: { min_temp: 5, max_temp: 30, target_temp_step: 0.5 } };
  card.hass = { config: { unit_system: { temperature: "°C" } } };
  assert.equal(card.validateTemperature(21.5, climate), "");
  assert.match(card.validateTemperature(31, climate), /maksimum/);
  assert.match(card.validateTemperature(21.2, climate), /krokowi/);
  card.hass.config.unit_system.temperature = "°F";
  climate.attributes = { min_temp: 50, max_temp: 86, target_temp_step: 1.8 };
  assert.equal(card.validateTemperature(20, climate), "");
  assert.match(card.validateTemperature(20.5, climate), /krokowi/);
  card.hass.config.unit_system.temperature = "";
  assert.match(card.validateTemperature(20, climate), /nieznana/);
  card.hass.config.unit_system.temperature = "°C";
  climate.attributes = {};
  assert.equal(card.validateTemperature(20, climate), "");
  assert.match(card.validateTemperature(NaN, climate), /skończoną/);
});
