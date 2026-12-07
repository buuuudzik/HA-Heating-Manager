import {
  LitElement,
  html as litHtml,
  css,
  svg as litSvg,
} from "lit";
import {t, localized, language, localizedTemplate} from '../web/locale.js'

const html = localizedTemplate(litHtml)
const svg = localizedTemplate(litSvg)

const CARD_VERSION = "1.11.30";

const ROOM_LABELS = localized(() => ({
  biuro: t("Biuro"),
  salon: t("Salon"),
  kuchnia: t("Kuchnia"),
  sypialnia: t("Sypialnia"),
  lazienka: t("Łazienka"),
  hol: t("Hol"),
}));

const DAYS = localized(() => ([
  ["mon", t("Poniedziałek")],
  ["tue", t("Wtorek")],
  ["wed", t("Środa")],
  ["thu", t("Czwartek")],
  ["fri", t("Piątek")],
  ["sat", t("Sobota")],
  ["sun", t("Niedziela")],
]));
const DAY_SHORT_LABELS = localized(() => ([t("Pn"), t("Wt"), t("Śr"), t("Cz"), t("Pt"), t("So"), t("Nd")]));
const MODES = localized(() => ([
  ["off", t("Wyłączone")],
  ["schedule", t("Harmonogram")],
  ["vacation", t("Wyjazd")],
  ["cozy", t("Komfort")],
]));
const SUGGESTION_FIELDS = localized(() => ([
  ["suggestOn", t("Sugeruj włączenie ogrzewania"), t("Przy temperaturze zewnętrznej do (°C)")],
  ["suggestOff", t("Sugeruj wyłączenie ogrzewania"), t("Przy temperaturze zewnętrznej od (°C)")],
]));
const GROUPINGS = localized(() => ([
  ["individual", t("Każdy dzień osobno")],
  ["weekdays", t("Dni robocze razem")],
  ["weekend", t("Weekend razem")],
  ["weekdays_weekend", t("Dni robocze i weekend osobno")],
  ["week", t("Cały tydzień razem")],
]));
const SETTINGS_FIELDS = localized(() => ([
  ["vacationTemperature", t("Temperatura wyjazdowa (°C)"), t("Stała nastawa w trybie Wyjazd, niezależna od dnia i godziny.")],
  ["cozyMinimumTemperature", t("Minimum komfortu (°C)"), t("Dolna granica nastawy w trybie Komfort po doliczeniu dodatku.")],
  ["cozyBoost", t("Dodatek komfortu (°C)"), t("Różnica doliczana do każdej nastawy z harmonogramu w trybie Komfort.")],
]));

function dayGroups(grouping) {
  const keys = DAYS().map(([key]) => key);
  if (grouping === "week") return [keys];
  const weekdays = ["weekdays", "weekdays_weekend"].includes(grouping);
  const weekend = ["weekend", "weekdays_weekend"].includes(grouping);
  return [
    ...(weekdays ? [keys.slice(0, 5)] : keys.slice(0, 5).map((day) => [day])),
    ...(weekend ? [keys.slice(5)] : keys.slice(5).map((day) => [day])),
  ];
}

function modeIcon(mode) {
  return svg`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    ${mode === "off" ? svg`
      <path d="M 12 3 V 12 M 7 5.5 A 8 8 0 1 0 17 5.5"></path>` :
    mode === "schedule" ? svg`
      <rect x="3" y="5" width="18" height="16" rx="2"></rect>
      <path d="M 3 10 H 21 M 8 3 V 7 M 16 3 V 7 M 8 14 H 10 M 14 14 H 16 M 8 17 H 10"></path>` :
    mode === "vacation" ? svg`
      <path d="M 4 20 H 20 M 12 20 V 10 M 12 10 C 8 6 4 8 3 12 C 6 10 9 10 12 10 C 15 10 18 10 21 12 C 20 8 16 6 12 10 Z"></path>
      <circle cx="18" cy="5" r="2"></circle>` :
    mode === "cozy" ? svg`
      <path d="M 12 3 C 12 7 8 8 8 12 C 8 14 9 15 10 16 C 10 13 12 12 13 11 C 13 14 16 14 16 17 C 16 19 14 21 12 21 C 8 21 5 18 5 14 C 5 9 9 6 12 3 Z"></path>` :
    svg`<circle cx="12" cy="12" r="9"></circle><path d="M 9.5 9 A 2.5 2.5 0 1 1 13 11.3 C 12 11.8 12 12.5 12 14 M 12 17 H 12.01"></path>`}
  </svg>`;
}


function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function validSchedule(schedule) {
  return (
    isObject(schedule) &&
    Object.keys(schedule).length > 0 &&
    Object.values(schedule).every(
      (zone) =>
        isObject(zone) &&
        DAYS().every(
          ([day]) =>
            Array.isArray(zone[day]) &&
            zone[day].length === 96 &&
            Array.from(zone[day]).every((value) => typeof value === "number" && Number.isFinite(value)),
        ),
    )
  );
}

function sameValue(left, right) {
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) &&
      left.length === right.length && left.every((value, index) => sameValue(value, right[index]));
  }
  if (isObject(left) || isObject(right)) {
    return isObject(left) && isObject(right) &&
      Object.keys(left).length === Object.keys(right).length &&
      Object.keys(left).every((key) => Object.hasOwn(right, key) && sameValue(left[key], right[key]));
  }
  return left === right;
}

function sameSchedule(left, right) {
  return validSchedule(left) && validSchedule(right) && sameValue(left, right);
}

function timeLabel(index) {
  return `${String(Math.floor(index / 4)).padStart(2, "0")}:${String((index % 4) * 15).padStart(2, "0")}`;
}

function periods(values) {
  const result = [];
  for (let start = 0; start < values.length;) {
    let end = start + 1;
    while (end < values.length && values[end] === values[start]) end++;
    result.push({ start, end, temperature: values[start] });
    start = end;
  }
  return result;
}

function finite(value) {
  return typeof value === "number" && Number.isFinite(value);
}

function validSuggestion(setting) {
  return isObject(setting) && typeof setting.enabled === "boolean" && finite(setting.outdoorTemperatureThreshold);
}

function climateActivity(climate) {
  const action = climate && typeof climate.state === "string" && !["unknown", "unavailable"].includes(climate.state)
    ? climate.attributes?.hvac_action : null;
  if (action === "heating") return { key: "heating", label: t("Grzeje"), description: t("Głowica zgłasza grzanie.") };
  if (action === "idle") return { key: "idle", label: t("Postój"), description: t("Głowica zgłasza postój.") };
  if (action === "off") return { key: "off", label: t("Wyłączona"), description: t("Głowica zgłasza wyłączenie.") };
  return { key: "unknown", label: t("Nieznany"), description: typeof action === "string" && action
    ? t("Nieznany stan głowicy ({{0}}).", action) : t("Stan głowicy jest nieznany lub niedostępny.") };
}

function valveReading(valve, states) {
  const kind = valve?.kind;
  const sensor = typeof valve?.entity === "string" ? states?.[valve.entity] : null;
  const value = sensorValue(sensor?.state);
  const percent = sensor?.attributes?.unit_of_measurement === "%" &&
    finite(value) && value >= 0 && value <= 100;
  if (kind === "position") {
    if (!percent) return { label: t("zawór: ?"), description: t("Pozycja zaworu jest nieznana lub nie ma prawidłowej skali procentowej.") };
    const position = value === 0 ? t("zamknięte") : t("otwarte");
    return { label: `${position} ${value}%`, description: t("Czujnik pozycji zaworu zgłasza: {{0}}, {{1}}%.", position, value) };
  }
  if (kind === "heating_demand") {
    if (!percent) return { label: t("zapotrz.: ?"), description: t("Zapotrzebowanie jest nieznane lub nie ma prawidłowej skali procentowej.") };
    return { label: t("zapotrz. {{0}}%", value), description: t("Zapotrzebowanie grzewcze: {{0}}%; nie potwierdza pozycji zaworu.", value) };
  }
  return { label: t("zawór: ?"), description: t("Brak skonfigurowanego czujnika pozycji lub zapotrzebowania.") };
}

function validDay(values) {
  return Array.isArray(values) && values.length === 96 && Array.from(values).every(finite);
}

function modeProjection(values, mode, settings) {
  if (!Array.isArray(values) || !values.every(finite)) return null;
  if (mode === "schedule") return [...values];
  if (mode === "vacation" && finite(settings?.vacationTemperature)) {
    return values.map(() => settings.vacationTemperature);
  }
  if (mode === "cozy" && finite(settings?.cozyBoost) && finite(settings?.cozyMinimumTemperature)) {
    const adjusted = values.map((value) => Math.max(value + settings.cozyBoost, settings.cozyMinimumTemperature));
    return adjusted.every(finite) ? adjusted : null;
  }
  return null;
}

function deltaLabel(delta) {
  const rounded = Math.round(delta * 1000) / 1000;
  return `${rounded > 0 ? "+" : ""}${rounded} °C`;
}

function comparisonPeriods(values, adjusted) {
  const result = [];
  for (let start = 0; start < values.length;) {
    let end = start + 1;
    while (end < values.length && values[end] === values[start] &&
           adjusted[end] === adjusted[start] && Math.floor(end / 96) === Math.floor(start / 96)) end++;
    result.push({ start, end, base: values[start], adjusted: adjusted[start] });
    start = end;
  }
  return result;
}

function comparisonLabel(period, week) {
  const prefix = week ? `${DAYS()[Math.floor(period.start / 96)][1]} ` : "";
  const start = week ? period.start % 96 : period.start;
  const end = week ? period.end - Math.floor(period.start / 96) * 96 : period.end;
  return `${prefix}${timeLabel(start)}–${timeLabel(end)}: ${period.base} → ${period.adjusted} °C (${deltaLabel(period.adjusted - period.base)})`;
}

function reportedTarget(helper, mode, zone, globalMode) {
  const heating = helper?.attributes?.heating;
  if (!["on", "off"].includes(helper?.state) ||
      mode === "off" || !MODES().some(([key]) => key === mode) || heating?.mode !== globalMode ||
      (heating?.zones?.[zone]?.mode ?? heating?.mode) !== mode) return null;
  const target = heating?.zones?.[zone]?.targetTemperature;
  return finite(target) ? target : null;
}

function temperature(value, unit, decimals) {
  return finite(value) ? `${decimals === undefined ? value : value.toFixed(decimals)} ${unit || ""}`.trim() : t("Nieznana");
}

function matchingSetpoint(target, setpoint, unit) {
  if (!finite(target) || !finite(setpoint)) return false;
  const celsius = unit === "°C" ? setpoint : unit === "°F" ? (setpoint - 32) * 5 / 9 : null;
  return finite(celsius) && Math.abs(target - celsius) < 1e-8;
}

function localTime(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return {
    day: get("weekday").toLowerCase(),
    quarter: (Number(get("hour")) * 60 + Number(get("minute"))) / 15,
  };
}

function historyDays(timeZone, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (type) => Number(parts.find((part) => part.type === type).value);
  const today = Date.UTC(get("year"), get("month") - 1, get("day"));
  return Object.fromEntries(Array.from({ length: 7 }, (_, offset) => {
    const date = new Date(today - offset * 86400000);
    return [DAYS()[(date.getUTCDay() + 6) % 7][0], date.toISOString().slice(0, 10)];
  }));
}

function sensorValue(state) {
  if (typeof state !== "string" || !state.trim()) return null;
  const value = Number(state);
  return finite(value) ? value : null;
}

function sensorTemperature(state) {
  const value = sensorValue(state?.state);
  const unit = state?.attributes?.unit_of_measurement;
  return unit === "°C" ? value : unit === "°F" && finite(value) ? (value - 32) * 5 / 9 : null;
}

function percentageValue(state) {
  const value = sensorValue(state?.state);
  return state?.attributes?.unit_of_measurement === "%" && finite(value) && value >= 0 && value <= 100 ? value : null;
}

function zoneStatistics(values) {
  const available = values.filter(finite);
  return {
    count: available.length, total: values.length,
    mean: available.length ? available.reduce((sum, value) => sum + value, 0) / available.length : null,
    min: available.length ? Math.min(...available) : null,
    max: available.length ? Math.max(...available) : null,
  };
}

function historyEntries(states) {
  return states.map((state) => ({ state, time: Date.parse(state.last_updated || state.last_changed) }))
    .filter((entry) => finite(entry.time)).sort((a, b) => a.time - b.time);
}

function chronologicalSamples(states, times, read) {
  const entries = historyEntries(states);
  let cursor = 0;
  let current = null;
  return times.map((time) => {
    while (cursor < entries.length && entries[cursor].time <= time) current = entries[cursor++].state;
    return read(current);
  });
}

function modeHistoryPeriods(states, start, end) {
  const entries = historyEntries(states);
  const result = [];
  let mode = null;
  let from = start;
  const read = (state) => MODES().some(([key]) => key === state?.state) ? state.state : null;
  for (const entry of entries) {
    if (entry.time <= start) { mode = read(entry.state); continue; }
    if (entry.time >= end) break;
    const next = read(entry.state);
    if (next === mode) continue;
    result.push({ start: from, end: entry.time, mode });
    from = entry.time;
    mode = next;
  }
  result.push({ start: from, end, mode });
  return result;
}

function centralHistoryData(groups, zones, outdoorEntity, modeEntity, start, end) {
  const byId = new Map(groups.map((group) => [group.find((state) => typeof state?.entity_id === "string")?.entity_id, group]));
  const times = [];
  for (let time = start; time < end; time += 900000) times.push(time);
  const temperatures = zones.map((zone) => chronologicalSamples(byId.get(zone.temperatureSensor) || [], times, sensorTemperature));
  const valves = zones.filter((zone) => ["position", "heating_demand"].includes(zone.valve?.kind) && typeof zone.valve.entity === "string");
  const demands = valves.map((zone) => chronologicalSamples(byId.get(zone.valve.entity) || [], times, percentageValue));
  const outdoor = chronologicalSamples(byId.get(outdoorEntity) || [], times, sensorTemperature);
  const samples = times.map((time, index) => {
    const stats = zoneStatistics(temperatures.map((values) => values[index]));
    const complete = stats.count > 0 && stats.count === stats.total;
    const demandValues = demands.map((values) => values[index]);
    return {
      time, end: Math.min(time + 900000, end),
      mean: complete ? stats.mean : null, min: complete ? stats.min : null, max: complete ? stats.max : null,
      outdoor: outdoor[index],
      demand: valves.length > 0 && demandValues.every(finite) ? demandValues.reduce((sum, value) => sum + value, 0) : null,
    };
  });
  return { start, end, samples, modes: modeHistoryPeriods(byId.get(modeEntity) || [], start, end),
    zoneCount: zones.length, valveCount: valves.length };
}

function centralModeStatistics(data) {
  return [...MODES(), [null, t("Nieznany")]].map(([mode, label]) => {
    let duration = 0;
    let temperatureDuration = 0;
    let demandDuration = 0;
    let outdoorDuration = 0;
    let temperatureSum = 0;
    let demandSum = 0;
    let outdoorSum = 0;
    let min = Infinity;
    let max = -Infinity;
    const intervals = data.modes.filter((period) => period.mode === mode);
    for (const period of intervals) {
      duration += period.end - period.start;
      for (const sample of data.samples) {
        const overlap = Math.max(0, Math.min(period.end, sample.end) - Math.max(period.start, sample.time));
        if (!overlap) continue;
        if (finite(sample.mean)) {
          temperatureDuration += overlap;
          temperatureSum += sample.mean * overlap;
          if (sample.time >= period.start && sample.time < period.end) {
            min = Math.min(min, sample.min);
            max = Math.max(max, sample.max);
          }
        }
        if (finite(sample.demand)) { demandDuration += overlap; demandSum += sample.demand * overlap; }
        if (finite(sample.outdoor)) { outdoorDuration += overlap; outdoorSum += sample.outdoor * overlap; }
      }
    }
    return { mode, label, duration, temperatureDuration, demandDuration, outdoorDuration,
      mean: temperatureDuration ? temperatureSum / temperatureDuration : null,
      min: finite(min) ? min : null, max: finite(max) ? max : null,
      demand: demandDuration ? demandSum / demandDuration : null,
      outdoor: outdoorDuration ? outdoorSum / outdoorDuration : null };
  }).filter((row) => row.duration > 0);
}

function historySamples(states, timeZone, dates, unit, start, end, sensor = false, attribute = "current_temperature") {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  });
  const byDate = Object.fromEntries(Object.values(dates).map((date) => [date, Array(96).fill(null)]));
  const entries = historyEntries(states);
  let cursor = 0;
  let current = null;
  for (let time = Math.ceil(start / 900000) * 900000; time <= end; time += 900000) {
    while (cursor < entries.length && entries[cursor].time <= time) current = entries[cursor++].state;
    const parts = formatter.formatToParts(new Date(time));
    const get = (type) => parts.find((part) => part.type === type).value;
    const date = `${get("year")}-${get("month")}-${get("day")}`;
    if (!byDate[date]) continue;
    const value = sensor ? sensorValue(current?.state) : current?.attributes?.[attribute];
    const sourceUnit = sensor ? current?.attributes?.unit_of_measurement || unit :
      current?.attributes?.temperature_unit || current?.attributes?.unit_of_measurement || unit;
    const valid = current && !["unknown", "unavailable"].includes(current.state) && finite(value);
    const converted = valid && sourceUnit === "°C" ? value :
      valid && sourceUnit === "°F" ? (value - 32) * 5 / 9 : null;
    byDate[date][Number(get("hour")) * 4 + Math.floor(Number(get("minute")) / 15)] =
      finite(converted) ? converted : null;
  }
  return Object.fromEntries(Object.entries(dates).map(([day, date]) => [day, byDate[date]]));
}

function estimateTemperatureRates(history) {
  const heating = [];
  const cooling = [];
  for (const values of Object.values(history || {})) {
    if (!Array.isArray(values)) continue;
    for (let start = 0; start + 4 < values.length; start++) {
      const sample = values.slice(start, start + 5);
      if (!sample.every(finite)) continue;
      const change = sample[4] - sample[0];
      if (change > 0) heating.push(change);
      if (change < 0) cooling.push(-change);
    }
  }
  const percentile = (values) => {
    if (values.length < 3) return null;
    values.sort((left, right) => left - right);
    return values[Math.floor((values.length - 1) * 0.8)];
  };
  return {
    heating: percentile(heating),
    cooling: percentile(cooling),
    heatingSamples: heating.length,
    coolingSamples: cooling.length,
  };
}

function simulateTemperature(values, initialTemperature, rates) {
  if (!Array.isArray(values) || !values.length || !values.every(finite) ||
      !finite(initialTemperature) || !finite(rates?.heating) || !finite(rates?.cooling)) return null;
  const forecast = [initialTemperature];
  for (let index = 1; index < values.length; index++) {
    const previous = forecast[index - 1];
    const target = values[index - 1];
    const rate = target >= previous ? rates.heating : rates.cooling;
    const change = Math.max(-rate / 4, Math.min(rate / 4, target - previous));
    forecast.push(previous + change);
  }
  return forecast;
}

function analyzeTemperatureSchedule(values, initialTemperature, rates) {
  if (!Array.isArray(values) || values.length < 96 || !values.every(finite)) {
    return { error: t("Szkic zawiera nieprawidłowe temperatury; popraw go przed analizą.") };
  }
  if (!finite(initialTemperature)) {
    return { error: t("Brak temperatury początkowej czujnika dla wybranego zakresu.") };
  }
  if (!finite(rates?.heating) || rates.heating <= 0 || !finite(rates?.cooling) || rates.cooling <= 0) {
    const missing = [
      !finite(rates?.heating) ? "wzrostu" : "",
      !finite(rates?.cooling) ? "spadku" : "",
    ].filter(Boolean).join(t(" i "));
    return { error: t("Za mało ciągłej historii czujnika do oszacowania tempa {{0}} temperatury (potrzeba co najmniej 3 jednogodzinnych odcinków).", missing) };
  }

  const recommendedValues = Array(values.length);
  const baselineForecast = simulateTemperature(values, initialTemperature, rates);
  const transitions = [];
  const anchors = periods(values);
  const plan = [{ start: 0, value: values[0] }];
  for (const anchor of anchors.slice(1)) {
    const previous = plan[plan.length - 1];
    const index = anchor.start;
    const target = anchor.temperature;
    const difference = target - previous.value;
    if (Math.abs(difference) < 1e-8) continue;
    const rate = difference > 0 ? rates.heating : rates.cooling;
    const neededMinutes = Math.ceil(Math.abs(difference) / rate * 60);
    const available = index - previous.start;
    const capacity = rate * available / 4;
    const reachable = Math.abs(difference) <= capacity + 1e-8;
    // Round inward to half a degree rather than propose unsupported tiny corrections.
    const limitedDifference = reachable ? difference :
      Math.sign(difference) * Math.floor((capacity + 1e-8) * 2) / 2;
    const limitedTarget = previous.value + limitedDifference;
    const steps = [];
    let remaining = Math.abs(limitedDifference);
    let value = previous.value;
    while (remaining > 1e-8) {
      const increment = Math.min(1, remaining);
      value += Math.sign(difference) * increment;
      steps.push({ value, duration: Math.ceil(increment / rate * 4 - 1e-8) });
      remaining -= increment;
    }
    const duration = steps.reduce((total, step) => total + step.duration, 0);
    const proposedPoints = [];
    if (duration <= available) {
      let start = index - duration;
      for (const step of steps) {
        start += step.duration;
        const point = { start, value: step.value };
        plan.push(point);
        if (start !== index || !reachable) proposedPoints.push(point);
      }
    } else {
      // Coarse quarter-hour spacing can require fewer steps than the temperature limit.
      plan.push({ start: index, value: limitedTarget });
      if (!reachable) proposedPoints.push({ start: index, value: limitedTarget });
    }
    if (!reachable && !steps.length) {
      plan.push({ start: index, value: previous.value });
      proposedPoints.push({ start: index, value: previous.value });
    }
    if (proposedPoints.length) {
      transitions.push({ index, target, neededMinutes, reachable,
        remaining: Math.abs(target - limitedTarget), points: proposedPoints });
    }
  }
  for (let index = 0; index < plan.length; index++) {
    recommendedValues.fill(plan[index].value, plan[index].start, plan[index + 1]?.start ?? values.length);
  }
  return {
    values,
    forecast: baselineForecast,
    recommendedValues,
    recommendedForecast: simulateTemperature(recommendedValues, initialTemperature, rates),
    transitions,
  };
}

function durationLabel(minutes) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return `${hours ? t("{{0}} godz. ", hours) : ""}${remainder ? `${remainder} min` : hours ? "" : "0 min"}`.trim();
}

function colorFor(value) {
  const hue = Math.max(0, Math.min(210, 210 - (value - 17) * 210 / 8));
  return `hsl(${hue}, 80%, 48%)`;
}

function pointsFromValues(values) {
  return periods(values).map((period) => ({ start: period.start, value: String(period.temperature) }));
}

function valuesFromPoints(points) {
  const values = Array(96);
  for (let index = 0; index < points.length; index++) {
    const point = points[index];
    const end = points[index + 1]?.start ?? 96;
    const value = point.value.trim() === "" ? NaN : Number(point.value);
    if (!Number.isInteger(point.start) || point.start < 0 || point.start >= end ||
        end > 96 || !finite(value) || (index === 0 && point.start !== 0)) return null;
    values.fill(value, point.start, end);
  }
  return points.length ? values : null;
}

function redundantPoint(points, index) {
  if (!Number.isInteger(index) || index <= 0 || index >= points.length) return false;
  const value = points[index].value;
  const previous = points[index - 1].value;
  return typeof value === "string" && value.trim() !== "" &&
    typeof previous === "string" && previous.trim() !== "" &&
    Number.isFinite(Number(value)) && Number.isFinite(Number(previous)) &&
    Number(value) === Number(previous);
}

function expandTemplatePeriods(periods) {
  if (!Array.isArray(periods) || !periods.length) throw new Error(t("Brak punktów profilu."));
  let previous = -1;
  const points = periods.map((point) => {
    if (!isObject(point) || typeof point.from !== "string" ||
        !/^(?:[01]\d|2[0-3]):(?:00|15|30|45)$/.test(point.from) ||
        !finite(point.temperature)) throw new Error(t("Nieprawidłowa godzina lub temperatura w profilu."));
    const [hour, minute] = point.from.split(":").map(Number);
    const start = hour * 4 + minute / 15;
    if (start <= previous || (previous === -1 && start !== 0)) {
      throw new Error(t("Punkty profilu muszą zaczynać się o 00:00 i rosnąć."));
    }
    previous = start;
    return { start, value: String(point.temperature) };
  });
  return valuesFromPoints(points);
}

class HeatingSchedule extends LitElement {
  static get properties() {
    return { hass: {}, config: {}, cardCollapsed: { state: true } };
  }

  constructor() {
    super();
    this.cardCollapsed = false;
    this.zone = "";
    this.day = null;
    this.draft = null;
    this.newPoint = "48";
    this.templateId = "";
    this.templateRoom = "";
    this.copyZone = "";
    this.copyDay = "";
    this.weekView = false;
    this.rampAnalysisEnabled = false;
    this.rampAnalysisScope = "day";
    this.collapsedZones = new Set();
    this.hiddenZones = new Set();
    this.zoneSearch = "";
    this.zoneFilterMode = "text";
    this.previewLegends = new Set();
    this.hiddenPreviewSeries = new Map();
    this.thermostatPreview = null;
    this.editZoom = false;
    this.gesture = null;
    this.busy = false;
    this.message = "";
    this.error = "";
    this.history = {};
    this.setpointHistory = {};
    this.historyDates = {};
    this.historyKey = "";
    this.historyNext = 0;
    this.historyError = "";
    this.historyLoading = false;
    this.historyRequest = 0;
    this.showThermostatHistory = false;
    this.centralSettings = false;
    this.thresholdDraft = null;
    this.thresholdError = "";
    this.centralAnalysis = false;
    this.centralAnalysisDays = 7;
    this.centralHistory = null;
    this.centralHistoryError = "";
    this.centralHistoryLoading = false;
    this.centralHistoryRequest = 0;
    this.centralHistoryKey = "";
    this.centralHistoryNext = 0;
    this.centralSample = 0;
  }

  setConfig(config) {
    if (config.time_zone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: config.time_zone });
      } catch (error) {
        throw new Error(t("Nieprawidłowa strefa czasowa harmonogramu: {{0}}", config.time_zone));
      }
    }
    this.config = {
      ...config,
    };
  }

  static getStubConfig() {
    return { type: "custom:heating-schedule" };
  }

  getCardSize() {
    return 5;
  }

  connectedCallback() {
    super.connectedCallback();
    this.clockTimer = window.setInterval(() => { this.refreshHistory(); this.refreshCentralHistory(); this.requestUpdate(); }, 60000);
  }

  disconnectedCallback() {
    this.cancelGesture();
    this.thermostatPreview = null;
    this.historyKey = "";
    this.historyNext = 0;
    this.historyRequest++;
    this.centralHistoryRequest++;
    this.centralHistoryLoading = false;
    this.centralHistoryKey = "";
    super.disconnectedCallback();
    window.clearInterval(this.clockTimer);
  }

  updated(changed) {
    super.updated(changed);
    if (changed.has("hass") || changed.has("config")) { this.refreshHistory(); this.refreshCentralHistory(); }
  }

  toggleCentralAnalysis() {
    this.centralAnalysis = !this.centralAnalysis;
    if (this.centralAnalysis) this.refreshCentralHistory(true);
    else {
      this.centralHistoryRequest++;
      this.centralHistoryLoading = false;
    }
    this.requestUpdate();
  }

  toggleCard() {
    this.cardCollapsed = !this.cardCollapsed;
    this.requestUpdate();
  }

  async refreshCentralHistory(force = false) {
    if (!this.centralAnalysis || !this.isConnected || !this.hass || !this.config) return;
    const zones = Object.values(this.zones).map((zone) => ({
      temperatureSensor: zone.temperatureSensor,
      valve: { entity: zone.valve?.entity, kind: zone.valve?.kind },
    }));
    const modeEntity = "heating_manager.mode";
    const outdoorEntity = this.outdoorEntity;
    const ids = [...new Set([outdoorEntity, ...zones.flatMap((zone) =>
      [zone.temperatureSensor, ["position", "heating_demand"].includes(zone.valve?.kind) ? zone.valve.entity : null])]
      .filter((id) => typeof id === "string" && id))].sort();
    const key = JSON.stringify([this.config.time_zone, this.centralAnalysisDays, zones, outdoorEntity, ids]);
    if (key !== this.centralHistoryKey) {
      this.centralHistoryKey = key;
      this.centralHistoryRequest++;
      this.centralHistoryLoading = false;
      this.centralHistory = null;
      this.centralSample = 0;
      this.centralHistoryError = "";
      this.centralHistoryNext = 0;
    }
    if (!this.config.time_zone || !zones.length || this.centralHistoryLoading ||
        (!force && Date.now() < this.centralHistoryNext)) return;
    const end = Date.now();
    const start = end - this.centralAnalysisDays * 86400000;
    const request = ++this.centralHistoryRequest;
    this.centralHistoryLoading = true;
    this.centralHistoryNext = end + 300000;
    this.requestUpdate();
    try {
      const path = `history/period/${encodeURIComponent(new Date(start).toISOString())}` +
        `?filter_entity_id=${encodeURIComponent(ids.join(","))}&end_time=${encodeURIComponent(new Date(end).toISOString())}&significant_changes_only=0`;
      const response = ids.length ? await this.hass.callApi("GET", path) : [];
      if (!Array.isArray(response) || response.some((group) => !Array.isArray(group))) {
        throw new Error(t("Nieprawidłowa odpowiedź historii HA."));
      }
      const modeHistory = this.hass.application.state.modeHistory.map(({ time, mode }) => ({
        entity_id: modeEntity, state: mode, last_updated: new Date(time).toISOString(),
      }));
      const data = centralHistoryData([...response, modeHistory], zones, outdoorEntity, modeEntity, start, end);
      if (request !== this.centralHistoryRequest) return;
      this.centralHistory = data;
      this.centralHistoryError = "";
    } catch (error) {
      if (request !== this.centralHistoryRequest) return;
      this.centralHistory = null;
      this.centralHistoryError = t("Nie udało się pobrać analizy centralnej: {{0}}", error.message || error);
    } finally {
      if (request === this.centralHistoryRequest) {
        this.centralHistoryLoading = false;
        this.requestUpdate();
      }
    }
  }

  async refreshHistory() {
    if (!this.isConnected || !this.hass || !this.config) return;
    const timeZone = this.config.time_zone;
    const ids = [...new Set([...Object.values(this.zones).flatMap((zone) => [zone?.climate, zone?.temperatureSensor]),
      this.outdoorEntity]
      .filter((id) => typeof id === "string" && (id.startsWith("climate.") || id.startsWith("sensor."))))].sort();
    const end = Date.now();
    const dates = timeZone ? historyDays(timeZone, new Date(end)) : {};
    const units = ids.map((id) => id.startsWith("sensor.")
      ? this.hass.states[id]?.attributes?.unit_of_measurement : this.unitFor(this.hass.states[id]));
    const key = JSON.stringify([timeZone, ids, dates, units]);
    if (key !== this.historyKey) {
      this.historyRequest++;
      this.historyKey = key;
      this.history = {};
      this.setpointHistory = {};
      this.historyDates = {};
      this.historyError = "";
      this.historyLoading = false;
      this.historyNext = 0;
    }
    if (!timeZone || !ids.length || this.historyLoading || Date.now() < this.historyNext) return;
    this.historyLoading = true;
    const request = ++this.historyRequest;
    this.historyNext = Date.now() + 300000;
    const start = end - 8 * 86400000;
    this.requestUpdate();
    try {
      const path = `history/period/${encodeURIComponent(new Date(start).toISOString())}` +
        `?filter_entity_id=${encodeURIComponent(ids.join(","))}&end_time=${encodeURIComponent(new Date(end).toISOString())}&significant_changes_only=0`;
      const response = await this.hass.callApi("GET", path);
      if (!Array.isArray(response) || response.some((group) => !Array.isArray(group))) {
        throw new Error(t("Nieprawidłowa odpowiedź historii HA."));
      }
      const history = {};
      const setpointHistory = {};
      for (const group of response) {
        const id = group.find((state) => typeof state?.entity_id === "string")?.entity_id;
        if (!ids.includes(id)) continue;
        const sensor = id.startsWith("sensor.");
        const unit = sensor ? this.hass.states[id]?.attributes?.unit_of_measurement : this.unitFor(this.hass.states[id]);
        history[id] = historySamples(group, timeZone, dates, unit, start, end, sensor);
        if (id.startsWith("climate.")) {
          setpointHistory[id] = historySamples(group, timeZone, dates, unit, start, end, false, "temperature");
        }
      }
      if (this.historyRequest !== request) return;
      this.history = history;
      this.setpointHistory = setpointHistory;
      this.historyDates = dates;
      this.historyError = "";
    } catch (error) {
      if (this.historyRequest !== request) return;
      this.history = {};
      this.setpointHistory = {};
      this.historyError = t("Nie udało się pobrać historii temperatury: {{0}}", error.message || error);
    } finally {
      if (this.historyRequest === request) {
        this.historyLoading = false;
        this.requestUpdate();
      }
    }
  }

  get currentTime() {
    return this.config?.time_zone ? localTime(this.config.time_zone) : null;
  }

  get selectedDay() {
    return this.day || this.currentTime?.day || "mon";
  }

  get helper() {
    return this.hass?.application?.helper;
  }

  get outdoorEntity() {
    return ["on", "off"].includes(this.helper?.state) ? this.helper?.attributes?.heating?.outdoorTemperature?.entity : null;
  }

  get outdoorReading() {
    const sensor = typeof this.outdoorEntity === "string" ? this.hass?.states?.[this.outdoorEntity] : null;
    return { value: sensorValue(sensor?.state), unit: sensor?.attributes?.unit_of_measurement || "" };
  }

  get outdoorSuggestion() {
    const { value, unit } = this.outdoorReading;
    const celsius = unit === "°C" ? value : unit === "°F" && finite(value) ? (value - 32) * 5 / 9 : null;
    const mode = this.hass.application.state.mode;
    const settings = this.helper?.attributes?.suggestionSettings;
    if (!finite(celsius)) return null;
    if (mode === "off" && validSuggestion(settings?.suggestOn) && settings.suggestOn.enabled &&
        celsius <= settings.suggestOn.outdoorTemperatureThreshold + 1e-8) return "cold";
    if (["schedule", "vacation", "cozy"].includes(mode) && validSuggestion(settings?.suggestOff) &&
        settings.suggestOff.enabled && celsius >= settings.suggestOff.outdoorTemperatureThreshold - 1e-8) return "warm";
    return null;
  }

  openCentralSettings() {
    if (this.busy) return;
    const settings = this.helper?.attributes?.suggestionSettings;
    this.thresholdBaseline = settings === undefined ? undefined : JSON.parse(JSON.stringify(settings));
    this.thresholdDraft = Object.fromEntries(SUGGESTION_FIELDS().map(([key]) => {
      const setting = isObject(settings?.[key]) ? settings[key] : {};
      return [key, {
        enabled: typeof setting.enabled === "boolean" ? setting.enabled : null,
        threshold: finite(setting.outdoorTemperatureThreshold) ? String(setting.outdoorTemperatureThreshold) : "",
      }];
    }));
    this.thresholdInitialDraft = JSON.parse(JSON.stringify(this.thresholdDraft));
    this.thresholdError = "";
    this.centralSettings = true;
    this.requestUpdate();
  }

  toggleCentralSettings() {
    if (this.busy) return;
    if (!this.centralSettings) {
      this.openCentralSettings();
      return;
    }
    this.centralSettings = false;
    this.thresholdDraft = null;
    this.thresholdError = "";
    this.requestUpdate();
  }

  get centralSettingsHasChanges() {
    if (!this.centralSettings || !this.thresholdDraft || !this.thresholdInitialDraft) return false;
    const comparable = (draft) => Object.fromEntries(SUGGESTION_FIELDS().map(([key]) => {
      const threshold = draft[key].threshold.trim();
      return [key, {
        enabled: draft[key].enabled,
        threshold: threshold && finite(Number(threshold)) ? Number(threshold) : threshold,
      }];
    }));
    return !sameValue(comparable(this.thresholdDraft), comparable(this.thresholdInitialDraft));
  }

  async saveCentralSettings() {
    if (this.busy || !this.thresholdDraft) return;
    const edited = isObject(this.thresholdBaseline) ? { ...this.thresholdBaseline } : {};
    for (const [key] of SUGGESTION_FIELDS()) {
      const draft = this.thresholdDraft[key];
      const value = draft.threshold.trim() ? Number(draft.threshold) : NaN;
      if (typeof draft.enabled !== "boolean" || !finite(value)) {
        this.thresholdError = t("Wybierz stan obu sugestii i podaj skończone progi temperatury.");
        this.requestUpdate();
        return;
      }
      edited[key] = { ...(isObject(edited[key]) ? edited[key] : {}), enabled: draft.enabled, outdoorTemperatureThreshold: value };
    }

    this.busy = true;
    this.thresholdError = "";
    this.message = "";
    this.requestUpdate();
    try {
      const latest = this.helper;
      if (!["on", "off"].includes(latest?.state) || !validSchedule(latest.attributes?.schedule)) {
        throw new Error(t("Stan aplikacji lub kompletny harmonogram jest niedostępny; zapis przerwany."));
      }
      if (!sameValue(this.thresholdBaseline, latest.attributes.suggestionSettings)) {
        throw new Error(t("Ustawienia sugestii zmieniły się podczas edycji. Anuluj edycję i rozpocznij ją ponownie."));
      }
      const updated = await this.hass.application.update("data", {
        revision: latest.revision, data: { suggestionSettings: edited },
      });
      const observed = this.hass.application.makeHelper(updated);
      if (!["on", "off"].includes(observed?.state) || !sameValue(edited, observed?.attributes?.suggestionSettings)) {
        throw new Error(t("Nie potwierdzono zapisanych ustawień; możliwy konflikt. Sprawdź aktualny stan aplikacji."));
      }
      this.centralSettings = false;
      this.message = t("Ustawienia sugestii zapisano w Heating Manager.");
    } catch (error) {
      this.thresholdError = t("Błąd zapisu lub potwierdzenia: {{0}} Zapis mógł zostać wykonany; sprawdź stan aplikacji.", error.message || error);
    } finally {
      this.busy = false;
      this.requestUpdate();
    }
  }

  get schedule() {
    return this.helper?.attributes?.schedule;
  }

  get zones() {
    const zones = this.helper?.attributes?.heating?.zones;
    return isObject(zones) ? zones : {};
  }

  toggleZone(zone) {
    if (!Object.hasOwn(this.zones, zone) || this.draft?.zone === zone) return;
    if (this.thermostatPreview?.zone === zone) this.thermostatPreview = null;
    if (this.collapsedZones.has(zone)) this.collapsedZones.delete(zone);
    else this.collapsedZones.add(zone);
    this.requestUpdate();
  }

  get zoneSearchTerms() {
    return this.zoneSearch.split(",").map((term) => term.trim().toLocaleLowerCase(language)).filter(Boolean);
  }

  get visibleZones() {
    const terms = this.zoneSearchTerms;
    return Object.keys(this.zones).filter((zone) => {
      if (this.draft?.zone === zone) return true;
      if (this.hiddenZones.has(zone)) return false;
      const name = (this.zones[zone]?.name || ROOM_LABELS()[zone] || zone).toLocaleLowerCase(language);
      return !terms.length || terms.some((term) => name.includes(term));
    });
  }

  toggleZoneVisibility(zone) {
    if (!Object.hasOwn(this.zones, zone) || this.draft?.zone === zone) return;
    if (this.hiddenZones.has(zone)) this.hiddenZones.delete(zone);
    else this.hiddenZones.add(zone);
    this.requestUpdate();
  }

  clearZoneFilters() {
    this.zoneSearch = "";
    this.hiddenZones.clear();
    this.requestUpdate();
  }

  get allZonesVisible() {
    const zones = Object.keys(this.zones);
    return zones.length > 0 && this.visibleZones.length === zones.length;
  }

  toggleAllZones() {
    if (this.busy || (this.draft && this.allZonesVisible)) return;
    if (!this.allZonesVisible) {
      this.clearZoneFilters();
      return;
    }
    this.hiddenZones = new Set(Object.keys(this.zones));
    this.requestUpdate();
  }

  unitFor(climate) {
    return climate?.attributes?.temperature_unit ||
      climate?.attributes?.unit_of_measurement ||
      this.hass?.config?.unit_system?.temperature || "";
  }

  climateFor(zone) {
    const id = this.zones[zone]?.climate;
    return typeof id === "string" ? this.hass?.states?.[id] : undefined;
  }

  get canEditSchedule() {
    return !this.hass.application.state.limited;
  }

  get canChangeMode() {
    const state = this.hass.application.state;
    return !state.limited || state.widgetActions?.mode === true;
  }

  canChangeZone(zone) {
    const state = this.hass.application.state;
    return !state.limited || state.widgetActions?.zones?.includes(zone);
  }

  async setMode(mode) {
    if (!this.canChangeMode) return;
    this.error = "";
    this.message = "";
    this.busy = true;
    this.requestUpdate();
    try {
      await this.hass.application.update("mode", { revision:this.hass.application.state.revision, mode });
      this.message = t("Zapisano tryb ogrzewania.");
    } catch (error) {
      this.error = t("Nie udało się zmienić trybu: {{0}}", error.message || error);
    } finally {
      this.busy = false;
      this.requestUpdate();
    }
  }

  async setZoneOverride(zone, action) {
    if (!this.canChangeZone(zone)) return;
    this.error = "";
    this.message = "";
    this.busy = true;
    this.requestUpdate();
    try {
      await this.hass.application.update("zone-override", {
        revision: this.hass.application.state.revision, zone, action,
      });
      this.message = t("Zapisano tryb lokalny.");
    } catch (error) {
      this.error = t("Nie udało się zmienić trybu lokalnego: {{0}}", error.message || error);
    } finally {
      this.busy = false;
      this.requestUpdate();
    }
  }

  renderZoneOverride(zone, override, globalMode, collapsed) {
    const canWrite = !this.busy && this.canChangeZone(zone) && typeof this.hass.application.update === "function";
    const until = override?.until == null ? null : new Intl.DateTimeFormat(language, {
      timeZone: this.hass.application.state.timeZone, dateStyle: "short", timeStyle: "short",
    }).format(override.until);
    const label = override?.mode === "cozy" ? t("Wymuszony komfort") : t("Ogrzewanie pomieszczenia wyłączone");
    return html`
      ${override ? html`<p class="zone-override-state">
        <strong>${label}</strong> · ${until ? t("Do {{0}}", until) : t("Do ręcznego wznowienia")}
        ${override.mode === "cozy" && globalMode === "off" ? html`<small>Globalne ogrzewanie jest wyłączone.</small>` : ""}
      </p>` : ""}
      ${collapsed ? "" : html`<div class="zone-override-actions" role="group" aria-label=${t("Tryb lokalny")}>
        <button type="button" ?disabled=${!canWrite || globalMode === "off"}
          @click=${() => this.setZoneOverride(zone, "comfort")}>Wymuś komfort · 4 h</button>
        <button type="button" ?disabled=${!canWrite}
          @click=${() => this.setZoneOverride(zone, "off24")}>Wyłącz · 24 h</button>
        <button type="button" ?disabled=${!canWrite || (override?.mode === "off" && override.until === null)}
          @click=${() => this.setZoneOverride(zone, "off")}>Wyłącz do odwołania</button>
        ${override ? html`<button type="button" ?disabled=${!canWrite}
          @click=${() => this.setZoneOverride(zone, "clear")}>Wróć do trybu globalnego</button>` : ""}
      </div>`}
    `;
  }

  startEdit(zone) {
    if (!this.canEditSchedule) return;
    if (!["on", "off"].includes(this.helper?.state) || !validSchedule(this.schedule)) {
      this.error = t("Edycja wymaga połączenia z aplikacją i kompletnego harmonogramu.");
      this.requestUpdate();
      return;
    }
    this.zone = zone;
    this.weekView = false;
    this.rampAnalysisEnabled = false;
    this.rampAnalysisScope = "day";
    this.editZoom = false;
    this.day = this.selectedDay;
    const baseline = JSON.parse(JSON.stringify(this.schedule));
    const days = Object.fromEntries(Object.entries(baseline).map(([key, schedule]) => [
      key, Object.fromEntries(DAYS().map(([day]) => [day, pointsFromValues(schedule[day])])),
    ]));
    const rawSettings = this.helper.attributes.zoneSettings;
    const zoneSettings = isObject(rawSettings) && isObject(rawSettings[zone]) ? rawSettings[zone] : {};
    this.draft = {
      baseline,
      days,
      zone,
      day: this.selectedDay,
      baselineSettings: rawSettings === undefined ? undefined : JSON.parse(JSON.stringify(rawSettings)),
      settings: Object.fromEntries(SETTINGS_FIELDS().map(([key]) => [key, finite(zoneSettings[key]) ? String(zoneSettings[key]) : ""])),
      grouping: Object.hasOwn(zoneSettings, "scheduleGrouping") ? String(zoneSettings.scheduleGrouping) : "",
      groupingPresent: Object.hasOwn(zoneSettings, "scheduleGrouping"),
      settingsChanged: false,
      conflictSources: {},
    };
    this.linkDayGroups();
    this.templateId = "";
    this.templateRoom = "";
    this.copyZone = zone;
    this.copyDay = DAYS()[(DAYS().findIndex(([day]) => day === this.draft.day) + DAYS().length - 1) % DAYS().length][0];
    this.error = "";
    this.message = "";
    this.requestUpdate();
  }

  get draftPoints() {
    return this.draft.days[this.draft.zone][this.draft.day];
  }

  get groupingKnown() {
    return GROUPINGS().some(([key]) => key === this.draft?.grouping);
  }

  get groupingConflicts() {
    if (!this.draft || !this.groupingKnown) return [];
    const days = this.draft.days[this.draft.zone];
    return dayGroups(this.draft.grouping).filter((group) => {
      if (group.every((day) => days[day] === days[group[0]])) return false;
      const first = valuesFromPoints(days[group[0]]);
      return group.some((day) => !first || !sameValue(first, valuesFromPoints(days[day])));
    });
  }

  linkDayGroups() {
    if (!this.draft || !this.groupingKnown) return;
    const days = this.draft.days[this.draft.zone];
    for (const group of dayGroups(this.draft.grouping)) {
      const first = valuesFromPoints(days[group[0]]);
      if (first && group.every((day) => sameValue(first, valuesFromPoints(days[day])))) {
        group.forEach((day) => { days[day] = days[group[0]]; });
      }
    }
  }

  setGrouping(grouping) {
    if (!this.draft || this.busy) return;
    this.cancelGesture();
    const days = this.draft.days[this.draft.zone];
    for (const [day] of DAYS()) days[day] = days[day].map((point) => ({ ...point }));
    this.draft.grouping = grouping;
    this.draft.groupingPresent = true;
    this.draft.settingsChanged = true;
    this.draft.conflictSources = {};
    this.linkDayGroups();
    this.error = "";
    this.requestUpdate();
  }

  resolveGrouping() {
    if (!this.draft || this.busy) return;
    const conflicts = this.groupingConflicts;
    if (!conflicts.length || conflicts.some((group) => !group.includes(this.draft.conflictSources[group[0]]) ||
        !valuesFromPoints(this.draft.days[this.draft.zone][this.draft.conflictSources[group[0]]]))) {
      this.error = t("Wybierz poprawny dzień źródłowy dla każdej różnej grupy.");
    } else {
      const days = this.draft.days[this.draft.zone];
      for (const group of conflicts) {
        const points = days[this.draft.conflictSources[group[0]]].map((point) => ({ ...point }));
        group.forEach((day) => { days[day] = points; });
      }
      this.draft.conflictSources = {};
      this.linkDayGroups();
      this.error = "";
      this.message = t("Grupy uzgodniono w szkicu. Zapisz, aby zachować zmiany.");
    }
    this.requestUpdate();
  }

  removePoint(index) {
    if (!this.draft || this.busy) return;
    if (!Number.isInteger(index) || index <= 0 || index >= this.draftPoints.length) {
      this.error = t("Nie można usunąć początku dnia ani nieistniejącego punktu.");
    } else {
      this.cancelGesture();
      this.draftPoints.splice(index, 1);
      this.error = "";
    }
    this.requestUpdate();
  }

  selectDay(day) {
    this.cancelGesture();
    this.day = day;
    this.weekView = false;
    if (this.draft && this.draft.day !== day) {
      this.draft.day = day;
      this.copyZone = this.draft.zone;
      this.copyDay = DAYS()[(DAYS().findIndex(([key]) => key === day) + DAYS().length - 1) % DAYS().length][0];
    }
    this.requestUpdate();
  }

  copyScheduleDay() {
    if (!this.draft || this.busy) return;
    const source = this.draft.days[this.copyZone]?.[this.copyDay];
    if (!Array.isArray(source) || !valuesFromPoints(source)) {
      this.error = t("Nie można skopiować dnia: wybrany harmonogram jest niedostępny lub nieprawidłowy.");
      this.message = "";
    } else {
      this.cancelGesture();
      const points = source.map((point) => ({ ...point }));
      const group = this.groupingKnown
        ? dayGroups(this.draft.grouping).find((days) => days.includes(this.draft.day))
        : [this.draft.day];
      group.forEach((day) => { this.draft.days[this.draft.zone][day] = points; });
      this.error = "";
      this.message = t("Skopiowano dzień do szkicu. Sprawdź wartości i zapisz zmiany.");
    }
    this.requestUpdate();
  }

  cancelGesture() {
    if (!this.gesture) return;
    const gesture = this.gesture;
    this.gesture = null;
    if (gesture.timer) window.clearTimeout(gesture.timer);
    if (gesture.svgElement?.hasPointerCapture(gesture.pointerId)) {
      gesture.svgElement.releasePointerCapture(gesture.pointerId);
    }
  }

  chartCoordinates(svgElement, event) {
    const matrix = svgElement.getScreenCTM();
    if (!matrix) throw new Error(t("Nie można odczytać położenia wykresu."));
    const point = svgElement.createSVGPoint();
    point.x = event.clientX;
    point.y = event.clientY;
    return point.matrixTransform(matrix.inverse());
  }

  snapTemperature(value) {
    const climate = this.climateFor(this.draft.zone);
    const attrs = climate?.attributes || {};
    const unit = this.unitFor(climate);
    const step = finite(attrs.target_temp_step) && attrs.target_temp_step > 0
      ? attrs.target_temp_step : null;
    if (step && finite(attrs.min_temp) && (unit === "°C" || unit === "°F")) {
      const deviceValue = unit === "°F" ? value * 9 / 5 + 32 : value;
      const rounded = attrs.min_temp + Math.round((deviceValue - attrs.min_temp) / step) * step;
      return Number((unit === "°F" ? (rounded - 32) * 5 / 9 : rounded).toFixed(6));
    }
    return Math.round(value * 2) / 2;
  }

  startChartGesture(event, min, max, chartWidth = 720) {
    if (this.busy || !this.draft || event.button !== 0 || this.gesture) return;
    if (event.target.closest("[data-remove-point]")) return;
    const svgElement = event.currentTarget;
    let position;
    try {
      position = this.chartCoordinates(svgElement, event);
    } catch (error) {
      this.error = error.message;
      this.requestUpdate();
      return;
    }
    if (position.x < 48 || position.x > chartWidth - 24 || position.y < 35 || position.y > 180) return;
    const handle = event.target.closest("[data-point-index]");
    const index = handle ? Number(handle.getAttribute("data-point-index")) : null;
    svgElement.setPointerCapture(event.pointerId);
    const gesture = {
      pointerId: event.pointerId, svgElement, min, max, chartWidth, origin: position,
      index, point: index === null ? null : this.draftPoints[index],
      zone: this.draft.zone, day: this.draft.day, moved: false,
    };
    this.gesture = gesture;
    if (index === null) {
      gesture.timer = window.setTimeout(() => {
        if (this.gesture !== gesture) return;
        const start = Math.round((gesture.origin.x - 48) * 96 / (gesture.chartWidth - 72));
        const points = this.draftPoints;
        if (start < 1 || start > 95 || points.some((point) => point.start === start)) {
          this.error = t("Wybierz wolny kwadrans pomiędzy 00:15 i 23:45.");
        } else {
          const previous = [...points].reverse().find((point) => point.start < start);
          const point = { start, value: previous.value };
          points.push(point);
          points.sort((a, b) => a.start - b.start);
          gesture.index = points.indexOf(point);
          gesture.point = point;
          this.error = "";
        }
        gesture.timer = null;
        this.requestUpdate();
      }, 600);
    }
    event.preventDefault();
  }

  moveChartGesture(event) {
    const gesture = this.gesture;
    if (!gesture || gesture.pointerId !== event.pointerId || !this.draft ||
        gesture.zone !== this.draft.zone || gesture.day !== this.draft.day) return;
    let position;
    try {
      position = this.chartCoordinates(gesture.svgElement, event);
    } catch (error) {
      this.error = error.message;
      this.cancelGesture();
      this.requestUpdate();
      return;
    }
    if (gesture.timer && Math.hypot(position.x - gesture.origin.x, position.y - gesture.origin.y) > 8) {
      window.clearTimeout(gesture.timer);
      gesture.timer = null;
      return;
    }
    if (!gesture.point) return;
    if (Math.hypot(position.x - gesture.origin.x, position.y - gesture.origin.y) < 0.5) return;
    const points = this.draftPoints;
    const index = points.indexOf(gesture.point);
    if (index < 0) return;
    if (!gesture.moved) {
      gesture.originalStart = gesture.point.start;
      gesture.originalValue = Number(gesture.point.value);
      gesture.moved = true;
    }
    if (index > 0) {
      const start = gesture.originalStart + Math.round((position.x - gesture.origin.x) * 96 / (gesture.chartWidth - 72));
      gesture.point.start = Math.max(points[index - 1].start + 1,
        Math.min((points[index + 1]?.start ?? 96) - 1, start));
    }
    const value = gesture.originalValue - (position.y - gesture.origin.y) * (gesture.max - gesture.min) / 145;
    gesture.point.value = String(this.snapTemperature(value));
    this.error = "";
    this.requestUpdate();
  }

  applyTemplate() {
    const templates = this.helper?.attributes?.scheduleTemplates;
    const template = Array.isArray(templates) ? templates.find((item) => item?.id === this.templateId) : null;
    try {
      if (!template || !isObject(template.rooms)) throw new Error(t("Wybrany szablon jest niedostępny lub nieprawidłowy."));
      const zone = this.draft.zone;
      if (!Object.hasOwn(this.draft.days, zone) || !Object.hasOwn(template.rooms, this.templateRoom) ||
          !isObject(template.rooms[this.templateRoom])) {
        throw new Error(t("Wybrany profil pomieszczenia jest niedostępny."));
      }
      const room = template.rooms[this.templateRoom];
      const weekday = expandTemplatePeriods(room.weekdays);
      const weekend = expandTemplatePeriods(room.weekend);
      for (const [index, [day]] of DAYS().entries()) {
        this.draft.days[zone][day] = pointsFromValues(index < 5 ? weekday : weekend);
      }
      this.linkDayGroups();
      this.error = "";
      this.message = t("Profil wczytano do szkicu strefy {{0}}. Dostosuj dni i zapisz zmiany w Heating Manager.", this.zones[zone]?.name || zone);
    } catch (error) {
      this.error = t("Nie można wczytać szablonu: {{0}}", error.message || error);
    }
    this.requestUpdate();
  }

  addPoint() {
    const start = Number(this.newPoint);
    const points = this.draftPoints;
    if (!Number.isInteger(start) || start < 1 || start > 95 || points.some((point) => point.start === start)) {
      this.error = t("Wybierz kwadrans, w którym nie ma jeszcze punktu.");
    } else {
      const previous = [...points].reverse().find((point) => point.start < start);
      points.push({ start, value: previous.value });
      points.sort((a, b) => a.start - b.start);
      this.error = "";
    }
    this.requestUpdate();
  }

  movePoint(index, value) {
    const points = this.draftPoints;
    const start = Number(value);
    const min = points[index - 1].start + 1;
    const max = (points[index + 1]?.start ?? 96) - 1;
    if (!Number.isInteger(start) || start < min || start > max) {
      this.error = t("Granica musi pozostać między sąsiednimi punktami.");
    } else {
      points[index].start = start;
      this.error = "";
    }
    this.requestUpdate();
  }

  validateTemperature(value, climate) {
    if (!Number.isFinite(value)) return t("Podaj skończoną temperaturę w °C.");
    const unit = this.unitFor(climate);
    if (unit !== "°C" && unit !== "°F") {
      return t("Nie można sprawdzić temperatury: jednostka termostatu jest nieznana.");
    }
    const deviceValue = unit === "°F" ? value * 9 / 5 + 32 : value;
    const attrs = climate?.attributes || {};
    if (finite(attrs.min_temp) && deviceValue < attrs.min_temp - 1e-8) {
      return t("Temperatura jest niższa od minimum termostatu ({{0}} {{1}}).", attrs.min_temp, unit);
    }
    if (finite(attrs.max_temp) && deviceValue > attrs.max_temp + 1e-8) {
      return t("Temperatura jest wyższa od maksimum termostatu ({{0}} {{1}}).", attrs.max_temp, unit);
    }
    if (finite(attrs.target_temp_step) && attrs.target_temp_step > 0 && finite(attrs.min_temp)) {
      const steps = (deviceValue - attrs.min_temp) / attrs.target_temp_step;
      if (Math.abs(steps - Math.round(steps)) > 1e-7) {
        return t("Temperatura nie odpowiada krokowi termostatu ({{0}} {{1}}, od {{2}} {{3}}).", attrs.target_temp_step, unit, attrs.min_temp, unit);
      }
    }
    return "";
  }

  get draftHasChanges() {
    if (!this.draft) return false;
    if (this.groupingConflicts.length || (this.draft.groupingPresent && !this.groupingKnown)) return false;
    let changed = false;
    if (this.draft.settingsChanged) {
      if (!this.groupingKnown || (this.draft.baselineSettings !== undefined &&
          !isObject(this.draft.baselineSettings) && !this.draft.repairSettings)) return false;
      const values = {};
      for (const [key] of SETTINGS_FIELDS()) {
        const text = this.draft.settings[key].trim();
        const value = text === "" ? NaN : Number(text);
        if (!finite(value)) return false;
        values[key] = value;
      }
      const old = isObject(this.draft.baselineSettings) ? this.draft.baselineSettings : {};
      const zone = isObject(old[this.draft.zone]) ? old[this.draft.zone] : {};
      changed = !sameValue({ ...zone, ...values, scheduleGrouping: this.draft.grouping }, old[this.draft.zone]);
    }
    for (const [zone, days] of Object.entries(this.draft.days)) {
      for (const [day] of DAYS()) {
        const values = valuesFromPoints(days[day]);
        if (!values) return false;
        if (values.some((value, index) => value !== this.draft.baseline[zone][day][index])) changed = true;
      }
    }
    return changed;
  }

  async save() {
    if (!this.draft || this.busy) return;
    this.cancelGesture();
    const draft = this.draft;
    const edited = JSON.parse(JSON.stringify(draft.baseline));
    let editedSettings;
    let changed = false;
    let scheduleChanged = false;
    this.error = "";
    if (this.groupingConflicts.length) {
      this.error = t("Najpierw rozwiąż konflikt dni w grupach.");
    }
    if (!this.error && draft.groupingPresent && !this.groupingKnown) {
      this.error = t("Wybierz prawidłowe grupowanie dni.");
    }
    if (!this.error && draft.settingsChanged) {
      if (draft.baselineSettings !== undefined && !isObject(draft.baselineSettings) && !draft.repairSettings) {
        this.error = t("Ustawienia stref są nieprawidłowe. Potwierdź ich zastąpienie przed zapisem.");
      } else if (!this.groupingKnown) {
        this.error = t("Wybierz prawidłowe grupowanie dni.");
      } else {
        const values = {};
        for (const [key, label] of SETTINGS_FIELDS()) {
          const text = draft.settings[key].trim();
          const value = text === "" ? NaN : Number(text);
          if (!finite(value)) {
            this.error = t("{{0}}: podaj skończoną liczbę.", label);
            break;
          }
          values[key] = value;
        }
        if (!this.error) {
          const climate = this.climateFor(draft.zone);
          for (const [key, label] of SETTINGS_FIELDS().slice(0, 2)) {
            const validation = this.validateTemperature(values[key], climate);
            if (validation) { this.error = `${label}: ${validation}`; break; }
          }
          if (!this.error) {
            const days = draft.days[draft.zone];
            for (const [day, label] of DAYS()) {
              const schedule = valuesFromPoints(days[day]);
              if (!schedule) { this.error = t("{{0}}: sprawdź punkty i temperatury.", label); break; }
              const projected = modeProjection(schedule, "cozy", values);
              if (!projected) { this.error = t("{{0}}: nie można obliczyć temperatury komfortu.", label); break; }
              const invalid = projected.map((value) => this.validateTemperature(value, climate)).find(Boolean);
              if (invalid) { this.error = `${label}, komfort: ${invalid}`; break; }
            }
          }
          if (!this.error) {
            editedSettings = isObject(draft.baselineSettings) ? JSON.parse(JSON.stringify(draft.baselineSettings)) : {};
            const previousZone = isObject(editedSettings[draft.zone]) ? editedSettings[draft.zone] : {};
            editedSettings[draft.zone] = { ...previousZone, ...values, scheduleGrouping: draft.grouping };
            changed = !sameValue(editedSettings, draft.baselineSettings);
          }
        }
      }
    }
    for (const zone of this.error ? [] : Object.keys(draft.days)) {
      for (const [day, label] of DAYS()) {
        const values = valuesFromPoints(draft.days[zone][day]);
        if (!values) {
          this.error = t("{{0}}, {{1}}: sprawdź punkty i temperatury.", zone, label);
          break;
        }
        const original = draft.baseline[zone][day];
        for (let index = 0; index < 96; index++) {
          if (values[index] === original[index]) continue;
          changed = true;
          scheduleChanged = true;
          const validation = this.validateTemperature(values[index], this.climateFor(zone));
          if (validation) {
            this.error = `${this.zones[zone]?.name || zone}, ${label}, ${timeLabel(index)}: ${validation}`;
            break;
          }
        }
        if (this.error) break;
        edited[zone][day] = values;
      }
      if (this.error) break;
    }
    if (!this.error && !changed) this.error = t("Harmonogram nie zawiera zmian do zapisania.");
    if (this.error) {
      this.requestUpdate();
      return;
    }

    this.busy = true;
    this.message = "";
    this.requestUpdate();
    try {
      const latest = this.helper;
      if (!["on", "off"].includes(latest?.state) || !validSchedule(latest.attributes?.schedule)) {
        throw new Error(t("Stan aplikacji lub kompletny harmonogram jest niedostępny; zapis przerwany."));
      }
      if (!sameSchedule(draft.baseline, latest.attributes.schedule)) {
        throw new Error(t("Harmonogram zmienił się podczas edycji. Anuluj edycję i rozpocznij ją ponownie."));
      }
      if (!sameValue(draft.baselineSettings, latest.attributes.zoneSettings)) {
        throw new Error(t("Ustawienia stref zmieniły się podczas edycji. Anuluj edycję i rozpocznij ją ponownie."));
      }
      if (!validSchedule(edited)) throw new Error(t("Wynikowy harmonogram jest nieprawidłowy."));

      const updated = await this.hass.application.update("data", {
        revision: latest.revision, data: { ...(scheduleChanged ? { schedule: edited } : {}),
          ...(editedSettings !== undefined ? { zoneSettings: editedSettings } : {}) },
      });
      const observed = this.hass.application.makeHelper(updated);
      if (!sameSchedule(edited, observed?.attributes?.schedule)) {
        throw new Error(t("Nie potwierdzono zapisanego harmonogramu; możliwy konflikt. Sprawdź aktualny stan aplikacji."));
      }
      if (editedSettings !== undefined && !sameValue(editedSettings, observed?.attributes?.zoneSettings)) {
        throw new Error(t("Nie potwierdzono zapisanych ustawień; możliwy konflikt. Sprawdź aktualny stan aplikacji."));
      }
      this.draft = null;
      this.message = t("Zmiany zapisano w Heating Manager. Aktualną nastawę grzejnika zobaczysz w podglądzie strefy.");
    } catch (error) {
      this.error = t("Błąd zapisu lub potwierdzenia: {{0}} Zapis mógł zostać wykonany; sprawdź stan aplikacji.", error.message || error);
    } finally {
      this.busy = false;
      this.requestUpdate();
    }
  }

  renderMetric(label, value, unit, icon, description = label, visibleLabel = label) {
    return html`
      <div class="zone-metric" title=${description} aria-label=${`${label}: ${temperature(value, unit)}. ${description}`}>
        <span class="metric-label" aria-hidden="true">${visibleLabel}</span>
        <span class="metric-value">
          <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
            ${icon === "room" ? svg`<path d="M 3 11 L 12 3 L 21 11 M 6 10 V 20 H 18 V 10 M 10 20 V 15 H 14 V 20"></path>` :
              icon === "target" ? svg`<circle cx="12" cy="12" r="8"></circle><circle cx="12" cy="12" r="3"></circle>` :
              svg`<rect x="4" y="6" width="16" height="12" rx="2"></rect><path d="M 8 9 V 15 M 12 9 V 15 M 16 9 V 15 M 6 20 H 18"></path>`}
          </svg>
          <strong aria-hidden="true">${temperature(value, unit)}</strong>
        </span>
      </div>
    `;
  }

  startThermostatPreview(zone, event) {
    if (event.type === "pointerdown") {
      if (event.button !== 0 || !event.isPrimary) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      this.thermostatPreview = { zone, pointerId: event.pointerId };
    } else {
      if (![" ", "Enter"].includes(event.key) || event.repeat) return;
      event.preventDefault();
      this.thermostatPreview = { zone, key: event.key };
    }
    this.requestUpdate();
  }

  stopThermostatPreview(zone, event) {
    const preview = this.thermostatPreview;
    if (!preview || preview.zone !== zone) return;
    if (event.type === "keyup" && preview.key !== event.key) return;
    if (["pointerup", "pointercancel", "lostpointercapture"].includes(event.type) &&
        preview.pointerId !== event.pointerId) return;
    this.thermostatPreview = null;
    this.requestUpdate();
  }

  renderZone(zone, data) {
    const climate = this.climateFor(zone);
    const activity = climateActivity(climate);
    const available = climate && !["unknown", "unavailable"].includes(climate.state);
    const helperAvailable = ["on", "off"].includes(this.helper?.state);
    const valve = valveReading(helperAvailable ? data?.valve : null, this.hass.states);
    const unit = this.unitFor(climate);
    const globalMode = this.hass.application.state.mode;
    const override = this.hass.application.state.zoneOverrides?.[zone];
    const mode = globalMode === "off" ? globalMode : override?.mode ?? globalMode;
    const target = reportedTarget(this.helper, mode, zone, globalMode);
    const publishedTarget = helperAvailable && mode !== "off" ? data?.targetTemperature : null;
    const setpoint = helperAvailable && available ? data?.currentSetpoint : null;
    const merged = target !== null && matchingSetpoint(target, setpoint, unit);
    const sensor = helperAvailable && typeof data?.temperatureSensor === "string"
      ? this.hass.states[data.temperatureSensor] : null;
    const roomTemperature = sensorValue(sensor?.state);
    const roomUnit = sensor?.attributes?.unit_of_measurement || "";
    const thermostatTemperature = typeof climate?.state === "string" && available
      ? climate.attributes?.current_temperature : null;
    const previewThermostat = this.thermostatPreview?.zone === zone;
    const showTargetArrow = finite(roomTemperature) && finite(target) && (roomUnit === "°C" || roomUnit === "°F");
    const publishedMode = data?.mode ?? this.helper?.attributes?.heating?.mode;
    const modeLabel = MODES().find(([key]) => key === mode)?.[1] || mode || t("nieznany");
    const currentTime = this.currentTime;
    const week = this.weekView;
    const editing = this.draft?.zone === zone;
    const editBlocked = editing && (this.groupingConflicts.length > 0 || (this.draft.groupingPresent && !this.groupingKnown));
    const collapsed = this.collapsedZones.has(zone) && !editing;
    const schedule = this.schedule?.[zone];
    const chartDays = week ? DAYS().map(([key]) => key) : [this.selectedDay];
    const ready = helperAvailable && chartDays.length > 0 &&
      chartDays.every((day) => validDay(schedule?.[day]));
    const chartValues = editing && !week ? valuesFromPoints(this.draftPoints) :
      ready ? chartDays.flatMap((day) => schedule[day]) : null;
    const settings = helperAvailable ? data?.settings : null;
    const rawZoneSettings = this.helper?.attributes?.zoneSettings?.[zone];
    const groupingLabel = helperAvailable && isObject(rawZoneSettings)
      ? GROUPINGS().find(([key]) => key === rawZoneSettings.scheduleGrouping)?.[1] : null;
    const settingsValid = isObject(rawZoneSettings) &&
      SETTINGS_FIELDS().every(([key]) => finite(rawZoneSettings[key])) &&
      GROUPINGS().some(([key]) => key === rawZoneSettings.scheduleGrouping);
    const projection = chartValues ? modeProjection(chartValues, globalMode, settings) : null;
    const currentBase = helperAvailable && currentTime && validDay(schedule?.[currentTime.day])
      ? schedule[currentTime.day][Math.floor(currentTime.quarter)] : null;
    const currentProjection = finite(currentBase) ? modeProjection([currentBase], mode, settings)?.[0] : null;
    const delta = finite(currentProjection) ? currentProjection - currentBase : null;
    const name = typeof data?.name === "string" ? data.name : zone;
    const historyDaysForZone = this.history[data?.temperatureSensor];
    const history = chartDays.map((day) => historyDaysForZone?.[day] || Array(96).fill(null));
    const hasHistory = history.some((day) => day.some(finite));
    const setpointHistory = chartDays.map((day) => this.setpointHistory[data?.climate]?.[day] || Array(96).fill(null));
    const hasSetpointHistory = setpointHistory.some((day) => day.some(finite));
    const rampAnalysis = editing && this.rampAnalysisEnabled && this.rampAnalysisScope === "day"
      ? this.getRampAnalysis() : null;
    const thermostatHistory = this.showThermostatHistory
      ? chartDays.map((day) => this.history[data?.climate]?.[day] || Array(96).fill(null)) : [];
    const hasThermostatHistory = thermostatHistory.some((day) => day.some(finite));
    const outdoorHistory = !editing && helperAvailable
      ? chartDays.map((day) => this.history[this.outdoorEntity]?.[day] || Array(96).fill(null)) : [];
    return html`
      <div class="zone ${editing ? "zone-editing" : "zone-preview"}">
        <div class="zone-header">
            <div class="zone-title">
              <h3>${name}</h3>
              ${this.canEditSchedule && !editing && !collapsed ? html`<button class="edit-icon" aria-label=${t("Edytuj harmonogram {{0}}", name)}
                title=${t("Edytuj harmonogram {{0}}", name)}
                ?disabled=${!!this.draft || this.busy || !validSchedule(this.schedule) ||
                  !Object.hasOwn(this.schedule || {}, zone) || !helperAvailable}
                @click=${() => this.startEdit(zone)}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M 4 20 L 5 16 L 17 4 L 20 7 L 8 19 Z M 15 6 L 18 9"></path>
                </svg>
              </button>` : ""}
              <button class="edit-icon" aria-label=${t("{{0}} strefę {{1}}", collapsed ? t("Rozwiń") : t("Zwiń"), name)}
                title=${editing ? t("Zakończ edycję, aby zwinąć strefę") : t("{{0}} strefę {{1}}", collapsed ? t("Rozwiń") : t("Zwiń"), name)}
                aria-expanded=${String(!collapsed)} ?disabled=${editing || this.busy}
                @click=${() => this.toggleZone(zone)}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d=${collapsed ? "M 6 9 L 12 15 L 18 9" : "M 6 15 L 12 9 L 18 15"}></path>
                </svg>
              </button>
            </div>
          <div class="zone-status">
            <div class="activity-details">
              <span class="climate-activity ${activity.key}" role="img" aria-label=${t("Stan głowicy: {{0}}. {{1}}", activity.label, activity.description)}
                title=${t("{{0}} Stan z encji HA nie potwierdza fizycznego przepływu ciepła.", activity.description)}>
                ${activity.key === "heating" ? modeIcon("cozy") : activity.key === "off" ? modeIcon("off") :
                  activity.key === "idle" ? svg`<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M 8 6 V 18 M 16 6 V 18"></path></svg>` : modeIcon("unknown")}
                <span aria-hidden="true">${activity.label}</span>
              </span>
              <small class="valve-reading" title=${valve.description} aria-label=${valve.description}>${valve.label}</small>
            </div>
            <span class="zone-mode mode-icon" role="img" aria-label=${`Tryb: ${modeLabel}`} title=${`Tryb: ${modeLabel}`}>
              ${modeIcon(mode)}
            </span>
          </div>
        </div>
        ${this.renderZoneOverride(zone, override, globalMode, collapsed)}
        ${!editing ? this.renderGroupingDiagram(groupingLabel ? rawZoneSettings.scheduleGrouping : null) : ""}
        ${!collapsed ? html`<div class="zone-metrics">
          <button class="room-preview" type="button"
            aria-label=${t("W pomieszczeniu: {{0}}. Przytrzymaj, aby podejrzeć temperaturę termostatu.{{1}}", temperature(roomTemperature, roomUnit), previewThermostat ? ` Termostat: ${temperature(thermostatTemperature, unit)}.` : "")}
            title="Przytrzymaj, aby podejrzeć temperaturę termostatu."
            @pointerdown=${(event) => this.startThermostatPreview(zone, event)}
            @pointerup=${(event) => this.stopThermostatPreview(zone, event)}
            @pointercancel=${(event) => this.stopThermostatPreview(zone, event)}
            @lostpointercapture=${(event) => this.stopThermostatPreview(zone, event)}
            @keydown=${(event) => this.startThermostatPreview(zone, event)}
            @keyup=${(event) => this.stopThermostatPreview(zone, event)}
            @blur=${(event) => this.stopThermostatPreview(zone, event)}
            @contextmenu=${(event) => event.preventDefault()}>
            ${this.renderMetric(t("W pomieszczeniu"), roomTemperature, roomUnit, "room", t("Temperatura z czujnika pomieszczenia."), t("Pomieszczenie"))}
            ${previewThermostat ? html`<small class="thermostat-preview">Termostat: ${temperature(thermostatTemperature, unit)}</small>` : ""}
          </button>
          ${showTargetArrow ? html`<span class="metric-arrow" role="img"
            aria-label="Porównanie temperatury pomieszczenia z celem ogrzewania; strzałka nie oznacza rzeczywistej zmiany temperatury."
            title="Porównanie z celem ogrzewania, nie kierunek rzeczywistej zmiany temperatury.">→</span>` : ""}
          ${mode === "off" ? this.renderMetric(t("Ostatnia nastawa grzejnika"), setpoint, unit, "radiator", t("Ostatnia odczytana nastawa; w trybie wyłączenia nie jest bieżącym celem."), t("Nastawa")) : merged
            ? this.renderMetric(t("Cel i nastawa"), target, "°C", "radiator", t("Cel i ostatnia odczytana nastawa grzejnika są zgodne."))
            : html`${this.renderMetric(t("Cel"), publishedTarget, "°C", "target", t("Ostatni obliczony cel ogrzewania."))}
              ${this.renderMetric(t("Nastawa grzejnika"), setpoint, unit, "radiator", t("Ostatnia odczytana nastawa grzejnika."), t("Nastawa"))}`}
        </div>
        ${helperAvailable && !settingsValid ? html`<small class="warning">Ustawienia strefy są niedostępne lub nieprawidłowe; można je sprawdzić w edycji.</small>` : ""}
        ${finite(publishedTarget) && target === null
          ? html`<small class="warning">${t("Cel pochodzi z ostatnio opublikowanego stanu (tryb: {{0}}) i może nie odpowiadać bieżącemu trybowi.", MODES().find(([key]) => key === publishedMode)?.[1] ?? t("nieznany"))}</small>`
          : ""}
        ${mode === "cozy" || mode === "vacation" ? html`
          <details class="mode-detail">
            <summary>
              <strong>${mode === "cozy"
                ? finite(settings?.cozyBoost) && finite(settings?.cozyMinimumTemperature) ? `${t("Harmonogram")} ${deltaLabel(settings.cozyBoost)}` : t("Ustawienia niedostępne")
                : finite(settings?.vacationTemperature) ? t("Stała {{0}} °C", settings.vacationTemperature) : t("Ustawienia niedostępne")}</strong>
              <span class="mode-help" aria-hidden="true"><svg viewBox="0 0 24 24" focusable="false">
                <circle cx="12" cy="12" r="9"></circle><path d="M 9.5 9 A 2.5 2.5 0 1 1 13 11.3 C 12 11.8 12 12.5 12 14 M 12 17 H 12.01"></path>
              </svg></span>
              <span class="visually-hidden">Rozwiń opis trybu</span>
            </summary>
            <div class="mode-detail-content">
            ${mode === "cozy"
              ? finite(settings?.cozyBoost) && finite(settings?.cozyMinimumTemperature)
                ? html`<span>Cel = wyższa z wartości: plan ${deltaLabel(settings.cozyBoost)} lub minimum ${settings.cozyMinimumTemperature} °C.</span>`
                : html`<span>Brak poprawnego dodatku lub minimum w danych backendu.</span>`
              : finite(settings?.vacationTemperature)
                ? html`<span>Cel nie zależy od harmonogramu; porównanie z planem zmienia się w ciągu dnia.</span>`
                : html`<span>Brak poprawnej temperatury wyjazdowej w danych backendu.</span>`}
            ${finite(delta) ? html`<span>Teraz względem planu: <strong>${deltaLabel(delta)}</strong>
              (${currentBase} → ${currentProjection} °C)${mode === "cozy" && currentBase + settings.cozyBoost < settings.cozyMinimumTemperature ? t(" · obowiązuje minimum komfortu") : ""}.</span>` : ""}
            <small>Wyliczenie poglądowe z ostatnio opublikowanych ustawień; dane mogą być opóźnione.</small>
            </div>
          </details>
        ` : mode === "off" ? html`<small>Tryb wyłączony; nie potwierdza wyłączenia grzejnika.
          ${helperAvailable && typeof data?.powerStatus === "string" ? t("Ostatni stan zasilania: {{0}}.", { off: t("wyłączony"), on: t("włączony"), turning_off: t("wyłączanie"), turning_on: t("włączanie"), unknown: t("nieznany") }[data.powerStatus] || t("nieznany")) : ""}</small>` :
          mode !== "schedule" ? html`<small class="warning">Nieznany lub niedostępny tryb: nie można obliczyć przebiegu docelowego.</small>` : ""}
        ${editing ? html`<div class="zoom-controls">
          <button ?disabled=${this.busy} aria-pressed=${String(this.editZoom)}
            @click=${() => { this.cancelGesture(); this.editZoom = !this.editZoom; this.requestUpdate(); }}>
            ${this.editZoom ? t("Dopasuj wykres") : t("Powiększ wykres")}
          </button>
          ${this.editZoom ? html`
            <button ?disabled=${this.busy} aria-label="Przewiń wykres w lewo"
              @click=${(event) => { const chart = event.currentTarget.closest(".zone").querySelector(".chart"); chart.scrollBy({ left: -chart.clientWidth * 0.75, behavior: "smooth" }); }}>←</button>
            <button ?disabled=${this.busy} aria-label="Przewiń wykres w prawo"
              @click=${(event) => { const chart = event.currentTarget.closest(".zone").querySelector(".chart"); chart.scrollBy({ left: chart.clientWidth * 0.75, behavior: "smooth" }); }}>→</button>
            <small>Przewiń wykres w poziomie, aby zobaczyć cały dzień.</small>` : ""}
        </div>` : ""}
        ${editing ? this.renderGroupingDiagram(this.draft.grouping) : ""}
        ${override && mode !== globalMode ? html`<small>Wykres pokazuje tryb globalny i bieżący cel pomieszczenia.</small>` : ""}
        ${!chartValues
          ? html`<small class="warning">Harmonogram ${week ? "tygodnia" : t("wybranego dnia")} jest niedostępny lub nieprawidłowy.</small>`
          : this.renderChart(chartValues, week ? null : this.selectedDay, editing && !editBlocked ? {
            name, editing: true, compact: true, mode: "schedule", history, thermostatHistory, setpointHistory, rampAnalysis, legendZone: `edit:${zone}`,
          } : { week, target, name, compact: true, projection, mode: globalMode, history, thermostatHistory, setpointHistory, outdoorHistory, zonePreview: true, legendZone: zone })}
        ${!this.config.time_zone ? html`<small>Historia temperatury wymaga ustawienia time_zone.</small>` :
          this.historyError ? html`<small class="warning" role="alert">${this.historyError}</small>` :
          this.historyLoading ? html`<small>Wczytywanie historii temperatury…</small>` :
          hasHistory ? week ? html`<small>Temperatura pomieszczenia: ostatnie wystąpienie każdego dnia tygodnia (widok nie jest chronologiczny).</small>` :
            this.selectedDay === currentTime?.day &&
              this.historyDates[this.selectedDay] === historyDays(this.config.time_zone)[this.selectedDay]
              ? "" : html`<small>Temperatura pomieszczenia: ${this.historyDates[this.selectedDay]}.</small>` :
          html`<small>Brak dostępnej historii temperatury pomieszczenia dla tego widoku.</small>`}
        ${this.config.time_zone && this.showThermostatHistory && !this.historyLoading && !this.historyError && !hasThermostatHistory
          ? html`<small>Brak dostępnej historii temperatury termostatu dla tego widoku.</small>` : ""}
        ${this.config.time_zone && !this.historyLoading && !this.historyError && !hasSetpointHistory
          ? html`<small>Brak dostępnej historii nastawy termostatu dla tego widoku.</small>` : ""}
        ${editing ? html`
          <small>Szkic harmonogramu bazowego: przeciągnij punkt poziomo lub pionowo. Przytrzymaj wolne miejsce wykresu, aby dodać punkt. Usunięcie punktu przedłuża poprzedni przedział.</small>
          ${!editBlocked ? this.renderTemplates() : ""}
          ${this.renderEditor()}
        ` : ""}` : ""}
      </div>
    `;
  }

  renderGroupingDiagram(grouping) {
    const label = GROUPINGS().find(([key]) => key === grouping)?.[1];
    if (!label) return html`<small class="zone-grouping">Grupowanie: ${t("nieznane")}</small>`;
    return html`
      <div class="zone-grouping" aria-label=${label} title=${`Grupowanie: ${label}`} role="group">
        ${dayGroups(grouping).map((group) => html`<span class="grouping-days">
          ${group.map((day) => html`<button type="button" class="grouping-day ${!this.weekView && this.selectedDay === day ? "selected" : ""}"
            aria-label=${DAYS().find(([key]) => key === day)[1]}
            aria-pressed=${String(!this.weekView && this.selectedDay === day)}
            aria-current=${!this.weekView && this.selectedDay === day ? "date" : "false"}
            ?disabled=${this.busy} @click=${() => this.selectDay(day)}
            title=${DAYS().find(([key]) => key === day)[1]}>
            ${DAY_SHORT_LABELS()[DAYS().findIndex(([key]) => key === day)]}
          </button>`)}
        </span>`)}
      </div>
    `;
  }

  renderChart(values, day, options = {}) {
    options = { ...options, legendZone: options.legendZone ||
      `${options.templatePreview ? "template" : options.editing ? "edit" : "chart"}:${options.name || this.draft?.zone || "schedule"}` };
    const hidden = this.hiddenPreviewSeries.get(options.legendZone);
    const visible = (key) => !hidden?.has(key);
    const now = this.currentTime;
    const rampAnalysis = options.rampAnalysis?.forecast ? options.rampAnalysis : null;
    const nowIndex = now && (options.week
      ? DAYS().findIndex(([key]) => key === now.day) * 96 + now.quarter
      : now.day === day ? now.quarter : null);
    const target = nowIndex !== null && nowIndex !== false && finite(options.target) ? options.target : null;
    const adjusted = options.mode !== "schedule" && options.projection ? options.projection : null;
    const history = options.history || [];
    const thermostatHistory = options.thermostatHistory || [];
    const setpointHistory = options.setpointHistory || [];
    const outdoorHistory = options.outdoorHistory || [];
    const outdoorValues = outdoorHistory.flat().filter(finite);
    const outdoorMin = outdoorValues.length ? Math.floor(Math.min(...outdoorValues) - 1) : null;
    const outdoorMax = outdoorValues.length ? Math.ceil(Math.max(...outdoorValues) + 1) : null;
    const scaleValues = [...values, ...(adjusted || []), ...(target === null ? [] : [target]),
      ...history.flat().filter(finite), ...thermostatHistory.flat().filter(finite), ...setpointHistory.flat().filter(finite),
      ...(rampAnalysis?.forecast || []), ...(rampAnalysis?.recommendedForecast || [])];
    const min = options.editing && this.gesture ? this.gesture.min : Math.floor(Math.min(...scaleValues) - (options.editing ? 3 : 1));
    const max = options.editing && this.gesture ? this.gesture.max : Math.ceil(Math.max(...scaleValues) + (options.editing ? 3 : 1));
    const segments = periods(values);
    const adjustedSegments = adjusted ? periods(adjusted) : [];
    const labeledSegments = adjusted ? adjustedSegments : segments;
    const zoomed = options.editing && this.editZoom;
    const chartWidth = zoomed ? 1440 : 720;
    const x = (index) => 48 + index * (chartWidth - (outdoorValues.length ? 110 : 72)) / values.length;
    const y = (value) => 180 - (value - min) / (max - min) * 145;
    const outdoorY = (value) => 180 - (value - outdoorMin) / (outdoorMax - outdoorMin) * 145;
    let lastLabelX = -Infinity;
    const visibleLabels = labeledSegments.filter((segment) => {
      const position = x(segment.start);
      if (position - lastLabelX < 52) return false;
      lastLabelX = position;
      return true;
    });
    const pointDetails = comparisonPeriods(adjusted || values, adjusted || values);
    const accessiblePeriods = pointDetails.map((period) => {
      const dayIndex = Math.floor(period.start / 96);
      const prefix = options.week ? `${DAYS()[dayIndex][1]} ` : "";
      const start = options.week ? period.start % 96 : period.start;
      const end = options.week ? period.end - dayIndex * 96 : period.end;
      return `${prefix}${timeLabel(start)}–${timeLabel(end)}: ${period.base} stopni`;
    }).join(", ");
    const comparisons = adjusted ? comparisonPeriods(values, adjusted) : [];
    const labels = options.week
      ? DAYS().map(([, label], index) => ({ index: index * 96 + 48, label: label.slice(0, 3) }))
      : [0, 24, 48, 72, 96].map((index) => ({ index, label: timeLabel(index) }));
    return html`
      <div class="chart ${zoomed ? "chart-zoomed" : ""} ${options.zonePreview ? "chart-preview" : ""}"
        title="Orientacyjne tło: dzień 06:00–18:00, noc 18:00–06:00. Nie są to godziny wschodu i zachodu słońca.">
        <svg viewBox=${`0 0 ${chartWidth} 220`}
          role="img" class=${options.editing ? "editable-chart" : ""}
          @pointerdown=${(event) => { if (options.editing && visible("plan")) this.startChartGesture(event, min, max, chartWidth); }}
          @pointermove=${(event) => { if (options.editing) this.moveChartGesture(event); }}
          @pointerup=${(event) => { if (this.gesture?.pointerId === event.pointerId) { this.cancelGesture(); this.requestUpdate(); } }}
          @pointercancel=${(event) => { if (this.gesture?.pointerId === event.pointerId) { this.cancelGesture(); this.requestUpdate(); } }}
          @lostpointercapture=${(event) => { if (this.gesture?.pointerId === event.pointerId) { this.cancelGesture(); this.requestUpdate(); } }}
          aria-label=${(options.templatePreview
            ? t("Porównanie szkicu z profilem {{0}}, {{1}}.", options.name, DAYS().find(([key]) => key === day)?.[1])
            : options.week
            ? t("Plan bazowy tygodnia, {{0}}. {{1}}{{2}}", options.name, adjusted ? t("Uwzględniono wyliczony przebieg aktualnego trybu. ") : "", target === null ? t("Cel nieznany.") : t("Ostatni cel ogrzewania: {{0}} stopni.", target))
            : t("Planowana temperatura, {{0}}.{{1}}", DAYS().find(([key]) => key === day)?.[1], target === null ? "" : t(" Ostatni cel ogrzewania: {{0}} stopni.", target))) +
            t(" {{0}}: {{1}}. {{2}}{{3}}{{4}}Orientacyjne tło: dzień 06:00–18:00, noc 18:00–06:00.", adjusted ? t("Kolorowa linia") : t("Plan"), accessiblePeriods, setpointHistory.some((dayValues) => dayValues.some(finite)) ? t("Linia nastawy pokazuje zarejestrowany atrybut temperature encji termostatu w danym trybie. ") : "", rampAnalysis ? t("Fioletowa linia przerywana pokazuje prognozę pomieszczenia. Zielona przerywana pokazuje wygładzony plan, a zielona ciągła prognozę po zmianie planu. ") : "", outdoorValues.length ? t("Temperatura zewnętrzna ma osobną skalę po prawej: od {{0}} do {{1}} °C. ", outdoorMin, outdoorMax) : "")}>
          ${Array.from({ length: options.week ? 7 : 1 }, (_, index) => {
            const start = index * 96;
            return svg`
              <rect x=${x(start)} y="35" width=${x(start + 24) - x(start)} height="145" class="chart-night"></rect>
              <rect x=${x(start + 24)} y="35" width=${x(start + 72) - x(start + 24)} height="145" class="chart-day"></rect>
              <rect x=${x(start + 72)} y="35" width=${x(start + 96) - x(start + 72)} height="145" class="chart-night"></rect>
            `;
          })}
          ${[min, (min + max) / 2, max].map((value) => svg`
            <line x1="48" x2=${x(values.length)} y1=${y(value)} y2=${y(value)} class="grid-line"></line>
            <text x="42" y=${y(value) + 4} text-anchor="end" class="axis-label">${Number(value.toFixed(1))}°</text>
          `)}
          ${outdoorValues.length ? [outdoorMin, (outdoorMin + outdoorMax) / 2, outdoorMax].map((value) => svg`
            <text x=${x(values.length) + 6} y=${outdoorY(value) + 4} text-anchor="start" class="outdoor-axis-label">${Number(value.toFixed(1))}°</text>
          `) : ""}
          ${labels.map(({ index, label }) => svg`
            <text x=${x(index)} y="205" text-anchor="middle" class="axis-label">${label}</text>
          `)}
          ${options.week ? DAYS().map((_, index) => svg`
            <line x1=${x(index * 96)} x2=${x(index * 96)} y1="35" y2="180" class="grid-line"></line>
          `) : ""}
          ${(visible("projection") ? comparisons : []).map((period) => svg`
            <rect x=${x(period.start)} y=${Math.min(y(period.base), y(period.adjusted))}
              width=${x(period.end) - x(period.start)} height=${Math.abs(y(period.base) - y(period.adjusted))}
              class=${period.adjusted >= period.base ? "adjustment-up" : "adjustment-down"}>
              <title>${comparisonLabel(period, options.week)}</title>
            </rect>
          `)}
          ${[history, thermostatHistory, outdoorHistory].map((series, seriesIndex) => (visible(["history", "thermostat", "outdoor"][seriesIndex]) ? series : []).map((dayValues, dayIndex) => {
            const paths = [];
            let path = [];
            dayValues.forEach((value, index) => {
              if (!finite(value)) {
                if (path.length) paths.push(path);
                path = [];
              } else {
                path.push({ x: x(dayIndex * 96 + index), y: seriesIndex === 2 ? outdoorY(value) : y(value) });
              }
            });
            if (path.length) paths.push(path);
            return paths.map((points) => points.length === 1
              ? svg`<circle class=${seriesIndex === 2 ? "outdoor-history-point" : seriesIndex ? "thermostat-history-point" : "history-point"} cx=${points[0].x} cy=${points[0].y} r="2"></circle>`
              : svg`<polyline class=${seriesIndex === 2 ? "outdoor-history-line" : seriesIndex ? "thermostat-history-line" : "history-line"} points=${points.map((point) => `${point.x},${point.y}`).join(" ")}></polyline>`);
          }))}
          ${(visible("setpoint") ? setpointHistory : []).map((dayValues, dayIndex) => {
            const paths = [];
            let path = [];
            dayValues.forEach((value, index) => {
              if (!finite(value)) {
                if (path.length) paths.push(path);
                path = [];
              } else {
                const point = { x: x(dayIndex * 96 + index), y: y(value) };
                if (path.length) {
                  const previous = path[path.length - 1];
                  if (previous.y !== point.y) path.push({ x: point.x, y: previous.y });
                }
                path.push(point);
              }
            });
            if (path.length) paths.push(path);
            return paths.map((points) => points.length === 1
              ? svg`<circle class="setpoint-history-point" cx=${points[0].x} cy=${points[0].y} r="3"></circle>`
              : svg`<polyline class="setpoint-history-line" points=${points.map((point) => `${point.x},${point.y}`).join(" ")}></polyline>`);
          })}
          ${(visible("plan") ? segments : []).map((segment, index) => svg`
            ${index ? svg`<line x1=${x(segment.start)} x2=${x(segment.start)}
              y1=${y(segments[index - 1].temperature)} y2=${y(segment.temperature)} class="step-line"></line>` : ""}
            <line x1=${x(segment.start)} x2=${x(segment.end)}
              y1=${y(segment.temperature)} y2=${y(segment.temperature)}
              stroke=${adjusted ? "var(--secondary-text-color, #666)" : colorFor(segment.temperature)}
              class=${adjusted ? "baseline-line" : "temperature-line"}></line>
            ${!adjusted ? svg`<circle cx=${x(segment.start)} cy=${y(segment.temperature)} r=${options.week ? "2" : "4"}
              fill=${colorFor(segment.temperature)}></circle>
            ` : ""}
          `)}
          ${(visible("projection") ? adjustedSegments : []).map((segment, index) => svg`
            ${index ? svg`<line x1=${x(segment.start)} x2=${x(segment.start)}
              y1=${y(adjustedSegments[index - 1].temperature)} y2=${y(segment.temperature)} class="step-line adjusted-step"></line>` : ""}
            <line x1=${x(segment.start)} x2=${x(segment.end)}
              y1=${y(segment.temperature)} y2=${y(segment.temperature)}
              stroke=${colorFor(segment.temperature)} class="temperature-line"></line>
          `)}
          ${rampAnalysis && visible("forecast") ? svg`<polyline class="ramp-forecast"
            points=${rampAnalysis.forecast.map((value, index) => `${x(index)},${y(value)}`).join(" ")}></polyline>` : ""}
          ${rampAnalysis && visible("recommendedForecast") ? svg`<polyline class="ramp-recommended-forecast"
            points=${rampAnalysis.recommendedForecast.map((value, index) => `${x(index)},${y(value)}`).join(" ")}></polyline>` : ""}
          ${rampAnalysis && visible("recommendedPlan") ? periods(rampAnalysis.recommendedValues).map((segment, index, segments) => svg`
            ${index ? svg`<line class="ramp-plan" x1=${x(segment.start)} x2=${x(segment.start)}
              y1=${y(segments[index - 1].temperature)} y2=${y(segment.temperature)}></line>` : ""}
            <line class="ramp-plan" x1=${x(segment.start)} x2=${x(segment.end)}
              y1=${y(segment.temperature)} y2=${y(segment.temperature)}></line>
          `) : ""}
          ${visible("recommendedPlan") ? rampAnalysis?.transitions?.flatMap((transition) => transition.points).map((point) => svg`
            <line x1=${x(point.start)} x2=${x(point.start)} y1="35" y2="180"
              class="ramp-recommendation-line"></line>
            <circle cx=${x(point.start)} cy=${y(point.value)} r="5"
              class="ramp-recommendation-point">
              <title>${options.week ? `${DAYS()[Math.floor(point.start / 96)][1]} ` : ""}Proponowany punkt ${timeLabel(options.week ? point.start % 96 : point.start)} · ${point.value} °C</title>
            </circle>
          `) || "" : ""}
          ${!options.editing && adjusted && visible("projection") ? labeledSegments.map((segment) => svg`
            <circle cx=${x(segment.start)} cy=${y(segment.temperature)} r=${options.week ? "2" : "4"}
              fill=${colorFor(segment.temperature)}></circle>
          `) : ""}
          ${!options.editing && visible(adjusted ? "projection" : "plan") ? visibleLabels.map((segment) => svg`
            <text x=${x(segment.start)} y=${y(segment.temperature) - 32}
              text-anchor="middle" class="point-time">${timeLabel(options.week ? segment.start % 96 : segment.start)}</text>
            <text x=${x(segment.start)} y=${y(segment.temperature) - 17}
              text-anchor="middle" class="point-temperature">${segment.temperature}</text>
          `) : ""}
          ${nowIndex !== null && nowIndex !== false ? svg`
            <line x1=${x(nowIndex)} x2=${x(nowIndex)} y1="25" y2="180" class="now-line"></line>
            <text x=${x(nowIndex)} y="19" text-anchor="middle" class="axis-label">teraz</text>
          ` : ""}
          ${target !== null && visible("target") ? svg`
            <circle cx=${x(nowIndex)} cy=${y(target)} r="7" class="target-point"></circle>
            <circle cx=${x(nowIndex)} cy=${y(target)} r="3" class="target-inner"></circle>
          ` : ""}
          ${options.editing && visible("plan") ? this.draftPoints.map((point, index) => svg`
            <circle cx=${x(point.start)} cy=${y(Number(point.value))} r="12"
              class="edit-handle" data-point-index=${index}>
              <title>${timeLabel(point.start)} · ${point.value} °C</title>
            </circle>
            <text x=${x(point.start)} y=${y(Number(point.value)) - 32}
              text-anchor="middle" class="point-time">${timeLabel(point.start)}</text>
            <text x=${x(point.start)} y=${y(Number(point.value)) - 17}
              text-anchor="middle" class="point-temperature">${point.value}</text>
            ${index > 0 ? svg`
              <g class="delete-point" role="button" tabindex=${this.busy ? "-1" : "0"}
                aria-label=${t("Usuń {{0}}punkt {{1}}", redundantPoint(this.draftPoints, index) ? t("zbędny ") : "", timeLabel(point.start))}
                aria-disabled=${String(this.busy)} data-remove-point=${index}
                transform=${`translate(${x(point.start) + 22} ${y(Number(point.value)) + 15})`}
                @pointerdown=${(event) => { event.stopPropagation(); }}
                @click=${(event) => { event.stopPropagation(); this.removePoint(index); }}
                @keydown=${(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    event.stopPropagation();
                    this.removePoint(index);
                  }
                }}>
                <title>Usuń punkt ${timeLabel(point.start)}</title>
                <circle r="10"></circle>
                <path d="M -3 -3 L 3 3 M 3 -3 L -3 3"></path>
              </g>
            ` : ""}
          `) : ""}
        </svg>
      </div>
      ${this.renderPreviewLegend(options.legendZone, [
        ["plan", options.templatePreview ? t("Linia przerywana: bieżący szkic") : adjusted ? t("Linia przerywana: plan bazowy") : t("Linia: plan bazowy"), ""],
        ...(adjusted ? [["projection", options.templatePreview ? t("Profil pomieszczenia") : t("Wyliczenie trybu"), ""]] : []),
        ...(rampAnalysis ? [
          ["forecast", t("Szacowana temperatura pomieszczenia"), "ramp-forecast-key"],
          ["recommendedForecast", t("Prognoza po zmianie planu"), "ramp-recommended-key"],
          ["recommendedPlan", t("Proponowany wygładzony plan i punkty"), "ramp-recommended-key"],
        ] : []),
        ...(setpointHistory.some((day) => day.some(finite)) ? [["setpoint", t("Nastawa termostatu (historia HA)"), "setpoint-history-key"]] : []),
        ...(history.some((day) => day.some(finite)) ? [["history", t("Czujnik pomieszczenia"), "history-key"]] : []),
        ...(thermostatHistory.some((day) => day.some(finite)) ? [["thermostat", t("Termostat"), "thermostat-history-key"]] : []),
        ...(outdoorValues.length ? [["outdoor", t("Na zewnątrz · prawa skala"), "outdoor-history-key"]] : []),
        ...(target !== null ? [["target", `Cel: ${target} °C`, "target-key"]] : []),
      ])}
      ${!options.compact ? html`
        <div class="legend"><span>Chłodniej · 17°C</span><span class="legend-gradient"></span><span>25°C · Cieplej</span></div>
        <small>Linia przedstawia plan, nie temperaturę pomieszczenia ani potwierdzony cel grzejnika.</small>` : ""}
      ${adjusted && options.templatePreview ? html`<details class="comparison">
        <summary>Różnice względem szkicu</summary>
        <ul>${comparisons.map((period) => html`<li>${comparisonLabel(period, options.week)}</li>`)}</ul>
      </details>` : ""}
      ${rampAnalysis ? html`<small>Zielona linia przerywana: proponowany wygładzony plan. Zielona ciągła: prognoza temperatury po zmianie planu.</small>` : ""}
    `;
  }

  renderPreviewLegend(zone, entries) {
    const open = this.previewLegends.has(zone);
    const hidden = this.hiddenPreviewSeries.get(zone) || new Set();
    return html`
      <button class="preview-legend-toggle" aria-expanded=${String(open)}
        @click=${() => {
          if (open) this.previewLegends.delete(zone);
          else this.previewLegends.add(zone);
          this.requestUpdate();
        }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M 9 6 H 21 M 9 12 H 21 M 9 18 H 21"></path>
          <circle cx="4" cy="6" r="1"></circle><circle cx="4" cy="12" r="1"></circle><circle cx="4" cy="18" r="1"></circle></svg>
        Legenda
      </button>
      ${open ? html`<div class="chart-key preview-legend" role="group" aria-label="Widoczne serie wykresu">
        ${entries.map(([key, label, icon]) => html`<button class=${hidden.has(key) ? "legend-hidden" : ""}
          aria-pressed=${String(!hidden.has(key))} @click=${() => {
            this.cancelGesture();
            if (hidden.has(key)) hidden.delete(key);
            else hidden.add(key);
            this.hiddenPreviewSeries.set(zone, hidden);
            this.requestUpdate();
          }}><i class=${icon}></i>${label}</button>`)}
      </div>` : ""}
    `;
  }

  getRampAnalysis() {
    if (!this.draft) return null;
    if (!this.config.time_zone) {
      return { error: t("Analiza wymaga time_zone, ponieważ korzysta z historii czujnika temperatury.") };
    }
    if (this.historyError) return { error: this.historyError };
    const sensorId = this.zones[this.draft.zone]?.temperatureSensor;
    const history = typeof sensorId === "string" ? this.history[sensorId] : null;
    if (!isObject(history)) {
      return { error: t("Brak historii skonfigurowanego czujnika temperatury pomieszczenia.") };
    }
    const rates = estimateTemperatureRates(history);
    const week = this.rampAnalysisScope === "week";
    const analysisDays = week ? DAYS().map(([day]) => day) : [this.draft.day];
    const values = analysisDays.flatMap((day) => {
      const points = this.draft.days[this.draft.zone][day];
      return valuesFromPoints(points) || [];
    });
    if (!values.length || values.length !== analysisDays.length * 96) {
      return { error: t("Szkic zawiera nieprawidłowe temperatury; popraw go przed analizą.") };
    }
    const initialDay = week ? "mon" : this.draft.day;
    const initialTemperature = history[initialDay]?.[0];
    if (!finite(initialTemperature)) {
      return { error: t("Brak temperatury czujnika o 00:00 dla {{0}}.", DAYS().find(([day]) => day === initialDay)?.[1]) };
    }
    const result = analyzeTemperatureSchedule(values, initialTemperature, rates);
    return {
      ...result,
      rates,
      week,
      historyDate: this.historyDates[initialDay] || "",
    };
  }

  applyRampRecommendation() {
    if (!this.draft || this.busy) return;
    const analysis = this.getRampAnalysis();
    if (analysis?.error || this.groupingConflicts.length ||
        (this.draft.groupingPresent && !this.groupingKnown)) {
      this.error = analysis?.error || t("Uzgodnij grupowanie dni przed zastosowaniem planu.");
      this.requestUpdate();
      return;
    }
    const days = this.draft.days[this.draft.zone];
    const proposals = analysis.week
      ? Object.fromEntries(DAYS().map(([day], index) =>
        [day, analysis.recommendedValues.slice(index * 96, (index + 1) * 96)]))
      : { [this.draft.day]: analysis.recommendedValues };
    const groups = this.groupingKnown ? dayGroups(this.draft.grouping) : DAYS().map(([day]) => [day]);
    for (const group of groups) {
      const selected = group.filter((day) => proposals[day]);
      if (!selected.length) continue;
      const first = proposals[selected[0]];
      if (selected.some((day) => !sameValue(first, proposals[day]))) {
        this.error = t("Propozycje tygodnia różnią się w połączonej grupie dni. Zastosuj analizę wybranego dnia do grupy lub zmień grupowanie.");
        this.requestUpdate();
        return;
      }
      const invalid = first.map((value) => this.validateTemperature(value, this.climateFor(this.draft.zone))).find(Boolean);
      if (invalid) {
        this.error = t("Nie można zastosować planu: {{0}}", invalid);
        this.requestUpdate();
        return;
      }
    }
    this.cancelGesture();
    for (const group of groups) {
      const selected = group.find((day) => proposals[day]);
      if (!selected) continue;
      const points = pointsFromValues(proposals[selected]);
      group.forEach((day) => { days[day] = points; });
    }
    this.error = "";
    this.message = t("Wygładzony plan zastosowano w szkicu. Zapisz, aby zachować zmiany.");
    this.requestUpdate();
  }

  renderRampAnalysis(analysis) {
    if (analysis.error) return html`<small class="warning" role="alert">${analysis.error}</small>`;
    const rates = t("Tempo z historii: wzrost {{0}} °C/h, spadek {{1}} °C/h", analysis.rates.heating.toFixed(2), analysis.rates.cooling.toFixed(2));
    return html`
      <small>${rates}. Plan jest wygładzany punktami pośrednimi (zmiany do 1 °C), z odstępami wynikającymi z tempa. Nie gwarantuje to osiągnięcia temperatury pomieszczenia na czas. ${analysis.historyDate ? t("Początek: {{0}}.", analysis.historyDate) : ""}</small>
      ${analysis.week ? html`
        <small>Prognoza tygodnia zaczyna się od temperatury z poniedziałku o 00:00. Historia poszczególnych dni to ich ostatnie wystąpienia, a nie ciągły pomiar jednego tygodnia.</small>
        ${this.renderChart(analysis.values, null, {
          week: true,
          name: this.zones[this.draft.zone]?.name || this.draft.zone,
          compact: true,
          mode: "schedule",
          history: DAYS().map(([day]) => this.history[this.zones[this.draft.zone]?.temperatureSensor]?.[day] || Array(96).fill(null)),
          rampAnalysis: analysis,
        })}
      ` : ""}
      ${analysis.transitions.length ? html`
        <ul class="ramp-results">
          ${analysis.transitions.map((transition) => {
            const transitionDay = analysis.week
              ? DAYS()[Math.floor(transition.index / 96)]?.[1] : DAYS().find(([day]) => day === this.draft.day)?.[1];
            const transitionTime = timeLabel(analysis.week ? transition.index % 96 : transition.index);
            return html`<li class=${transition.reachable ? "" : "warning"}>
              <strong>${transitionDay ? `${transitionDay} · ` : ""}${transitionTime}: ${transition.target} °C</strong>
              <span>Czas potrzebny na zmianę: ${durationLabel(transition.neededMinutes)}.</span>
              ${transition.reachable
                ? html`<span>Propozycja stopniowego przejścia bez przesuwania pełnej nastawy wcześniej:</span>`
                : html`<span>Za mało czasu: proponowany cel ograniczono o ${transition.remaining.toFixed(1)} °C.</span>`}
              ${transition.points.map((point) => html`<span>
                ${analysis.week ? `${DAYS()[Math.floor(point.start / 96)][1]} ` : ""}${timeLabel(analysis.week ? point.start % 96 : point.start)} → ${point.value} °C
              </span>`)}
            </li>`;
          })}
        </ul>
        <button ?disabled=${this.busy} @click=${() => this.applyRampRecommendation()}>Zastosuj wygładzony plan do szkicu</button>
        <small>Cała propozycja jest stosowana jednorazowo; zbędne punkty o tej samej temperaturze są usuwane. Połączone dni pozostają grupą. Nie zapisuje to harmonogramu ani nie steruje ogrzewaniem.</small>
      ` : html`<small>Brak zmian potrzebnych do wygładzenia planu. Prognoza pomieszczenia może nadal odbiegać od nastawy.</small>`}
    `;
  }

  renderEditor() {
    const draft = this.draft;
    const points = this.draftPoints;
    const conflicts = this.groupingConflicts;
    const blocked = conflicts.length > 0 || (draft.groupingPresent && !this.groupingKnown);
    const climate = this.climateFor(draft.zone);
    const rampAnalysis = this.rampAnalysisEnabled ? this.getRampAnalysis() : null;
    const attrs = climate?.attributes || {};
    const limitsComplete = finite(attrs.min_temp) && finite(attrs.max_temp) &&
      finite(attrs.target_temp_step) && attrs.target_temp_step > 0;
    return html`
      <div class="editor">
        <strong>Punkty: ${this.zones[draft.zone]?.name || draft.zone} · ${DAYS().find(([key]) => key === draft.day)?.[1]}</strong>
        <details class="settings">
          <summary>Ustawienia strefy i grupowanie dni</summary>
          <div class="settings-content">
            ${!isObject(draft.baselineSettings) || !isObject(draft.baselineSettings[draft.zone])
              ? html`<small class="warning">Ustawienia strefy są niedostępne lub nieprawidłowe. Wprowadź wartości przed ich zapisem.</small>` : ""}
            ${draft.baselineSettings !== undefined && !isObject(draft.baselineSettings) ? html`
              <label class="repair-settings"><input type="checkbox" ?checked=${!!draft.repairSettings}
                ?disabled=${this.busy} @change=${(event) => { draft.repairSettings = event.target.checked; draft.settingsChanged = true; this.requestUpdate(); }}>
                Zastąp nieprawidłowe ustawienia stref nowym obiektem</label>` : ""}
            ${SETTINGS_FIELDS().map(([key, label, description]) => html`<label>${label}
              <input type="number" step="any" .value=${draft.settings[key]} ?disabled=${this.busy}
                aria-describedby=${"schedule-help-"+key}
                @input=${(event) => { draft.settings[key] = event.target.value; draft.settingsChanged = true; this.requestUpdate(); }}>
              <small id=${"schedule-help-"+key}>${description}</small>
            </label>`)}
            <label>Grupowanie dni
              <select aria-describedby="schedule-grouping-help" ?disabled=${this.busy} @change=${(event) => this.setGrouping(event.target.value)}>
                <option value="" ?selected=${!this.groupingKnown}>Nieznane — wybierz grupowanie</option>
                ${GROUPINGS().map(([key, label]) => html`<option value=${key} ?selected=${draft.grouping === key}>${label}</option>`)}
              </select>
            </label>
            <small id="schedule-grouping-help">Dni z tej samej grupy mają wspólny plan. Jeśli obecnie się różnią, wybierz dzień, którego plan zastosujesz do całej grupy.</small>
          </div>
        </details>
        ${!draft.groupingPresent ? html`<small class="warning">Grupowanie nie zostało jeszcze opublikowane; dni są edytowane osobno.</small>` :
          !this.groupingKnown ? html`<small class="warning">Nieznane grupowanie: ${draft.grouping || "(puste)"}. Wybierz poprawne ustawienie.</small>` : ""}
        ${conflicts.length ? html`
          <div class="group-conflicts" role="alert">
            <strong>Dni w grupach różnią się. Wybierz źródło dla każdej grupy.</strong>
            ${conflicts.map((group) => html`<label>${group.map((day) => DAYS().find(([key]) => key === day)[1]).join(", ")}
              <select ?disabled=${this.busy} @change=${(event) => { draft.conflictSources[group[0]] = event.target.value; this.requestUpdate(); }}>
                <option value="" ?selected=${!draft.conflictSources[group[0]]}>Wybierz dzień źródłowy</option>
                ${group.map((day) => html`<option value=${day} ?selected=${draft.conflictSources[group[0]] === day}>${DAYS().find(([key]) => key === day)[1]}</option>`)}
              </select>
            </label>`)}
            <small>Potwierdzenie zastąpi pozostałe dni grupy w szkicu; zapis nastąpi dopiero po wybraniu „Zapisz”.</small>
            <button ?disabled=${this.busy} @click=${() => this.resolveGrouping()}>Potwierdź grupy</button>
          </div>` : ""}
        ${this.groupingKnown && !conflicts.length ? html`<small>Edytowane dni: ${dayGroups(draft.grouping).find((group) => group.includes(draft.day)).map((day) => DAYS().find(([key]) => key === day)[1]).join(", ")}.</small>` : ""}
        ${!blocked ? html`
        <small>Temperatura obowiązuje od punktu do następnego punktu. Przesuwaj granice co 15 minut; zmiany są widoczne na wykresie przed zapisem.</small>
        <div class="ramp-analysis">
          <label class="history-toggle">
            <input type="checkbox" .checked=${this.rampAnalysisEnabled} ?disabled=${this.busy}
              @change=${(event) => { this.rampAnalysisEnabled = event.target.checked; this.requestUpdate(); }}>
            Analizuj tempo zmian temperatury
          </label>
          ${this.rampAnalysisEnabled ? html`
            <label>Zakres analizy
              <select .value=${this.rampAnalysisScope} ?disabled=${this.busy}
                @change=${(event) => { this.rampAnalysisScope = event.target.value; this.requestUpdate(); }}>
                <option value="day">Wybrany dzień</option>
                <option value="week">Cały tydzień</option>
              </select>
            </label>
            ${rampAnalysis ? this.renderRampAnalysis(rampAnalysis) : ""}
          ` : ""}
        </div>
        <details class="copy-schedule">
          <summary>Kopiuj harmonogram z innego dnia</summary>
          <div class="copy-controls">
            <label>Ze strefy
              <select ?disabled=${this.busy} @change=${(event) => { this.copyZone = event.target.value; this.requestUpdate(); }}>
                ${Object.keys(draft.days).map((zone) => html`<option value=${zone} ?selected=${this.copyZone === zone}>${this.zones[zone]?.name || zone}</option>`)}
              </select>
            </label>
            <label>Z dnia
              <select ?disabled=${this.busy} @change=${(event) => { this.copyDay = event.target.value; this.requestUpdate(); }}>
                ${DAYS().map(([day, label]) => html`<option value=${day} ?selected=${this.copyDay === day}>${label}</option>`)}
              </select>
            </label>
            <button ?disabled=${this.busy} @click=${() => this.copyScheduleDay()}>Kopiuj</button>
          </div>
          <small>Kopiowanie zastąpi bieżący dzień i jego grupę w szkicu, także niezapisane zmiany. Źródłem jest bieżący szkic.</small>
        </details>
        ` : ""}
        <details class="point-list">
        <summary>Dokładna edycja punktów i dodawanie z klawiatury</summary>
        ${points.map((point, index) => {
          const end = points[index + 1]?.start ?? 96;
          const min = index ? points[index - 1].start + 1 : 0;
          const max = index ? end - 1 : 0;
          return html`
            <div class="point">
              <div class="point-heading">
                <strong>${timeLabel(point.start)}–${timeLabel(end)}</strong>
                ${index ? html`<button class="remove" ?disabled=${this.busy} aria-label=${t("Usuń punkt {{0}}", timeLabel(point.start))}
                  @click=${() => { points.splice(index, 1); this.error = ""; this.requestUpdate(); }}>Usuń</button>` : ""}
              </div>
              <div class="point-controls">
                ${index ? html`<label class="boundary">Granica: ${timeLabel(point.start)}
                  <input type="range" min=${min} max=${max} step="1" .value=${String(point.start)}
                    aria-label=${t("Granica punktu {{0}}", index + 1)} ?disabled=${this.busy}
                    @input=${(event) => this.movePoint(index, event.target.value)} />
                </label>` : html`<small>Początek dnia</small>`}
                <label>Temperatura (°C)
                  <input type="number" step="any" .value=${point.value}
                    aria-label=${t("Temperatura od {{0}}", timeLabel(point.start))} ?disabled=${this.busy}
                    @input=${(event) => { point.value = event.target.value; this.requestUpdate(); }} />
                </label>
              </div>
            </div>
          `;
        })}
        <div class="row">
          <label>Nowy punkt
            <select ?disabled=${this.busy} @change=${(event) => { this.newPoint = event.target.value; }}>
              ${Array.from({ length: 95 }, (_, index) => html`<option value=${index + 1} ?selected=${this.newPoint === String(index + 1)}>${timeLabel(index + 1)}</option>`)}
            </select>
          </label>
          <button ?disabled=${this.busy} @click=${() => this.addPoint()}>Dodaj punkt</button>
        </div>
        </details>
        ${!limitsComplete ? html`<small class="warning">Brak pełnych limitów lub kroku termostatu. Sprawdź, czy temperatura jest obsługiwana przez urządzenie.</small>` : ""}
        ${!this.unitFor(climate) ? html`<small class="warning">Brak jednostki termostatu: zapis jest zablokowany.</small>` : ""}
        ${this.error ? html`<p class="error" role="alert">${this.error}</p>` : ""}
        ${this.message ? html`<p role="status">${this.message}</p>` : ""}
        <div class="row">
          <button class=${this.draftHasChanges ? "active" : ""} ?disabled=${this.busy} @click=${() => this.save()}>Zapisz</button>
          <button ?disabled=${this.busy} @click=${() => { this.cancelGesture(); this.draft = null; this.error = ""; this.requestUpdate(); }}>Anuluj</button>
        </div>
      </div>
    `;
  }

  renderTemplates() {
    const templates = this.helper?.attributes?.scheduleTemplates;
    if (!Array.isArray(templates) || !templates.length) {
      return html`<small>W konfiguracji nie ma szablonów. Możesz edytować harmonogram ręcznie.</small>`;
    }
    const available = templates.filter((item) => isObject(item) &&
      typeof item.id === "string" && item.id && typeof item.name === "string" && isObject(item.rooms));
    const rooms = [...new Set(available.flatMap((item) => Object.keys(item.rooms)))];
    const variants = available.filter((item) => Object.hasOwn(item.rooms, this.templateRoom));
    const selected = variants.find((item) => item.id === this.templateId);
    let preview = null;
    let previewError = "";
    if (selected) {
      try {
        const room = selected.rooms[this.templateRoom];
        if (!isObject(room)) throw new Error(t("Nieprawidłowy profil pomieszczenia."));
        const weekday = expandTemplatePeriods(room.weekdays);
        const weekend = expandTemplatePeriods(room.weekend);
        preview = { weekday, weekend };
      } catch (error) {
        previewError = t("Nieprawidłowy profil: {{0}}", error.message || error);
      }
    }
    const current = valuesFromPoints(this.draftPoints);
    const isWeekend = ["sat", "sun"].includes(this.draft.day);
    const candidate = preview ? (isWeekend ? preview.weekend : preview.weekday) : null;
    const zoneName = this.zones[this.draft.zone]?.name || this.draft.zone;
    return html`
      <details class="editor templates">
        <summary><strong>Szablon pomieszczenia dla: ${zoneName}</strong></summary>
        <div class="template-content">
        <small>Wybierz profil podobny do sposobu korzystania z tego pomieszczenia. Podgląd porównuje go ze szkicem wybranego dnia.</small>
        ${available.length !== templates.length ? html`<small class="warning">Niektóre szablony są nieprawidłowe i zostały pominięte.</small>` : ""}
        <label>Typ pomieszczenia
          <select ?disabled=${this.busy} @change=${(event) => {
            this.templateRoom = event.target.value;
            const options = available.filter((item) => Object.hasOwn(item.rooms, this.templateRoom));
            this.templateId = options.length === 1 ? options[0].id : "";
            this.requestUpdate();
          }}>
            <option value="" ?selected=${!this.templateRoom}>Wybierz pomieszczenie</option>
            ${rooms.map((room) => html`<option value=${room} ?selected=${this.templateRoom === room}>${ROOM_LABELS()[room] || room}</option>`)}
          </select>
        </label>
        ${this.templateRoom ? html`
          <label>Wariant harmonogramu
            <select ?disabled=${this.busy} @change=${(event) => {
              this.templateId = event.target.value;
              this.requestUpdate();
            }}>
              <option value="" ?selected=${!selected}>Wybierz wariant</option>
              ${variants.map((item) => html`<option value=${item.id} ?selected=${selected?.id === item.id}>${item.name}</option>`)}
            </select>
          </label>
        ` : ""}
        ${selected ? html`
          ${typeof selected.description === "string" ? html`<small>${selected.description}</small>` : ""}
          ${previewError ? html`<small class="warning">${previewError}</small>` : ""}
          ${candidate && current ? html`
            <strong>Porównanie · ${DAYS().find(([day]) => day === this.draft.day)?.[1]} (${isWeekend ? "weekend" : t("dzień roboczy")})</strong>
            ${this.renderChart(current, this.draft.day, {
              compact: true, projection: candidate, mode: "template",
              templatePreview: true, name: ROOM_LABELS()[this.templateRoom] || this.templateRoom,
            })}
          ` : candidate ? html`<small class="warning">Popraw temperatury w szkicu, aby zobaczyć porównanie.</small>` : ""}
          <small class="warning">Wczytanie zastąpi cały tydzień strefy ${zoneName} w szkicu, w tym niezapisane zmiany. Pozostałe strefy nie zostaną zmienione.</small>
          <button ?disabled=${this.busy || !preview} @click=${() => this.applyTemplate()}>Wczytaj profil do szkicu</button>
        ` : ""}
        <small>Zmiany szablonu w szkicu dotyczą harmonogramu, nie definicji szablonu.</small>
        </div>
      </details>
    `;
  }

  renderCentralChart(data) {
    const visible = (key) => !this.hiddenPreviewSeries.get("central")?.has(key);
    const x = (time) => 65 + (time - data.start) / (data.end - data.start) * 760;
    const values = data.samples.flatMap((sample) => [sample.min, sample.max, sample.outdoor]).filter(finite);
    const low = values.length ? Math.floor(Math.min(...values)) - 1 : 0;
    const high = values.length ? Math.ceil(Math.max(...values)) + 1 : 30;
    const y = (value) => 240 - (value - low) / (high - low) * 200;
    const demandHigh = Math.max(100, data.valveCount * 100);
    const demandY = (value) => 350 - value / demandHigh * 70;
    const modeY = (mode) => {
      const index = MODES().findIndex(([key]) => key === mode);
      return index < 0 ? 380 : 460 - index * 20;
    };
    const label = (time) => new Intl.DateTimeFormat(language, {
      timeZone: this.config.time_zone, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    }).format(new Date(time));
    const line = (key, scale, step = false) => {
      let previous = false;
      return data.samples.map((sample, index) => {
        if (!finite(sample[key])) { previous = false; return ""; }
        const segment = `${previous ? "L" : "M"} ${x(sample.time)} ${scale(sample[key])}`;
        previous = true;
        return segment + (step || !finite(data.samples[index + 1]?.[key]) ? ` H ${x(sample.end)}` : "");
      }).join(" ");
    };
    const selected = data.samples[Math.min(this.centralSample, data.samples.length - 1)];
    const selectedMode = selected && data.modes.find((period) => selected.time >= period.start && selected.time < period.end)?.mode;
    const reading = (value) => temperature(value, "°C", 1);
    const markedChanges = new Set();
    let lastMarkerX = -Infinity;
    for (const period of data.modes) {
      if (period.start <= data.start || x(period.start) - lastMarkerX < 24) continue;
      markedChanges.add(period.start);
      lastMarkerX = x(period.start);
    }
    return html`
      <div class="chart central-chart">
        <svg viewBox="0 0 980 515" role="img"
          aria-label="Historia wszystkich stref: średnia, minimum i maksimum temperatury, temperatura zewnętrzna, suma procentów grzania oraz linia trybu. Szczegóły dostępne suwakiem i w zestawieniu okresów.">
          ${[...MODES(), [null, t("Nieznany")]].map(([mode, name]) => svg`
            <line x1="65" x2="825" y1=${modeY(mode)} y2=${modeY(mode)} class="grid-line"></line>
            <text x="835" y=${modeY(mode) + 4} class="axis-label central-mode-label">${name}</text>
          `)}
          ${visible("mode") ? data.modes.map((period, index) => svg`
            <rect x=${x(period.start)} y="40" width=${x(period.end) - x(period.start)} height="200"
              fill=${period.mode === "vacation" ? "#1687d1" : period.mode === "cozy" ? "#d97706" : period.mode === "off" ? "#777" : "#18864b"}
              opacity=".08"><title>${MODES().find(([key]) => key === period.mode)?.[1] || t("Nieznany")}: ${label(period.start)} – ${label(period.end)}</title></rect>
            <path d=${`M ${x(period.start)} ${modeY(period.mode)} H ${x(period.end)}`}
              class="central-mode-line"></path>
            ${markedChanges.has(period.start) ? svg`<line x1=${x(period.start)} x2=${x(period.start)} y1="40" y2="350" class="central-mode-change"></line>` : ""}
            ${period.start > data.start ? svg`<line x1=${x(period.start)} x2=${x(period.start)} y1=${modeY(data.modes[index - 1]?.mode)}
                y2=${modeY(period.mode)} class="central-mode-line"></line>` : ""}
          `) : ""}
          ${Array.from({ length: 5 }, (_, index) => {
            const value = low + (high - low) * index / 4;
            return svg`<line x1="65" x2="825" y1=${y(value)} y2=${y(value)} class="grid-line"></line>
              <text x="58" y=${y(value) + 4} text-anchor="end" class="axis-label">${value.toFixed(1)}°C</text>`;
          })}
          ${[0, demandHigh / 2, demandHigh].map((value) => svg`
            <line x1="65" x2="825" y1=${demandY(value)} y2=${demandY(value)} class="grid-line"></line>
            <text x="835" y=${demandY(value) + 4} class="axis-label">${value}%</text>`)}
          <text x="65" y="270" class="axis-label">Suma zaworów / demand (nie kW)</text>
          <text x="65" y="370" class="axis-label">Tryb ogrzewania</text>
          ${visible("mean") ? svg`<path d=${line("mean", y)} class="central-mean-line"></path>` : ""}
          ${visible("min") ? svg`<path d=${line("min", y)} class="central-min-line"></path>` : ""}
          ${visible("max") ? svg`<path d=${line("max", y)} class="central-max-line"></path>` : ""}
          ${visible("outdoor") ? svg`<path d=${line("outdoor", y)} class="central-outdoor-line"></path>` : ""}
          ${visible("demand") ? svg`<path d=${line("demand", demandY, true)} class="central-demand-line"></path>` : ""}
          ${Array.from({ length: 5 }, (_, index) => {
            const time = data.start + (data.end - data.start) * index / 4;
            return svg`<text x=${x(time)} y="505" text-anchor="middle" class="axis-label">${label(time)}</text>`;
          })}
          ${selected ? svg`<line x1=${x(selected.time)} x2=${x(selected.time)} y1="40" y2="470" class="now-line"></line>` : ""}
        </svg>
      </div>
      ${this.renderPreviewLegend("central", [
        ["mean", t("Średnia stref"), "central-mean-key"],
        ["min", t("Minimum stref"), "central-min-key"],
        ["max", t("Maksimum stref"), "central-max-key"],
        ["outdoor", t("Na zewnątrz"), "outdoor-history-key"],
        ["demand", t("Suma grzania · {{0}}/{{1}} stref", data.valveCount, data.zoneCount), "central-demand-key"],
        ["mode", t("Tryb i tło"), "central-mode-key"],
      ])}
      <small>Linia trybu: poziom odpowiada nazwie po prawej, nie mocy grzania. Pionowy skok oznacza zmianę trybu.</small>
      ${selected ? html`
        <label>Odczyt z wykresu · ${label(selected.time)}
          <input class="central-scrubber" type="range" min="0" max=${data.samples.length - 1} step="1"
            .value=${String(Math.min(this.centralSample, data.samples.length - 1))} aria-label="Moment na wykresie analizy centralnej"
            @input=${(event) => { this.centralSample = Number(event.target.value); this.requestUpdate(); }}>
        </label>
        <small>Tryb: ${MODES().find(([key]) => key === selectedMode)?.[1] || t("Nieznany")} ·
          średnia ${reading(selected.mean)} · min ${reading(selected.min)} · max ${reading(selected.max)} ·
          zewnętrzna ${reading(selected.outdoor)} · suma grzania ${finite(selected.demand) ? `${selected.demand.toFixed(1)}%` : t("Nieznana")}</small>
      ` : ""}
    `;
  }

  renderCentralAnalysis() {
    const zones = Object.values(this.zones);
    const stats = zoneStatistics(zones.map((zone) => sensorTemperature(this.hass.states[zone.temperatureSensor])));
    const liveHeating = [["position", t("Otwarcie zaworów")], ["heating_demand", t("Demand · zapotrzebowanie")]].map(([kind, label]) => {
      const configured = zones.filter((zone) => zone.valve?.kind === kind && typeof zone.valve.entity === "string");
      const values = configured.map((zone) => percentageValue(this.hass.states[zone.valve.entity]));
      const count = values.filter(finite).length;
      const sum = values.length > 0 && count === values.length ? values.reduce((total, value) => total + value, 0) : null;
      return { kind, label, count, total: values.length, sum, mean: finite(sum) ? sum / values.length : null };
    });
    const reading = (value) => temperature(value, "°C", 1);
    const data = this.centralHistory;
    const rows = data ? centralModeStatistics(data) : [];
    const baseline = rows.find((row) => row.mode === "schedule");
    const difference = (value, reference) => finite(value) && finite(reference)
      ? deltaLabel(Math.round((value - reference) * 10) / 10) : "—";
    const dateLabel = (time) => new Intl.DateTimeFormat(language, {
      timeZone: this.config.time_zone, dateStyle: "short", timeStyle: "short",
    }).format(new Date(time));
    const coverage = (valid, total) => `${Math.round(valid / total * 100)}%`;
    return html`
      <section class="editor central-analysis" aria-label="Centralna analiza ogrzewania">
        <h3>Analiza ogrzewania i wpływu trybu</h3>
        <div class="row">
          <strong>Teraz: średnia ${reading(stats.mean)} · min ${reading(stats.min)} · max ${reading(stats.max)}</strong>
          <small>Dostępne czujniki: ${stats.count}/${stats.total}. Wszystkie strefy, bez filtrów listy.</small>
        </div>
        <div class="row live-heating" aria-label="Bieżące otwarcie zaworów i demand">
          ${liveHeating.map((metric) => html`<div class="zone-metric">
            <span class="metric-label">${metric.label} · teraz</span>
            <strong>${finite(metric.mean) ? `${metric.mean.toFixed(1)}%` : t("Nieznane")}</strong>
            <small>Średnia · suma ${finite(metric.sum) ? `${metric.sum.toFixed(1)}%` : t("Nieznana")}</small>
            <small>Dostępne: ${metric.count}/${metric.total} · skonfigurowane w ${metric.total}/${zones.length} stref.</small>
          </div>`)}
        </div>
        <small>Otwarcie i demand są liczone osobno z bieżących stanów HA. Brak odczytu blokuje wskaźnik danej grupy.
          Procenty nie są pomiarem mocy; demand nie potwierdza otwarcia zaworu.</small>
        <div class="row">
          <label>Historia
            <select .value=${String(this.centralAnalysisDays)}
              @change=${(event) => { this.centralAnalysisDays = Number(event.target.value); this.refreshCentralHistory(); this.requestUpdate(); }}>
              ${[1, 7, 14, 30].map((days) => html`<option value=${days} ?selected=${this.centralAnalysisDays === days}>Ostatnie ${days === 1 ? t("24 godziny") : t("{{0}} dni", days)}</option>`)}
            </select>
          </label>
          <button ?disabled=${this.centralHistoryLoading || !this.config.time_zone || !zones.length}
            @click=${() => this.refreshCentralHistory(true)}>Odśwież</button>
          <button @click=${() => this.toggleCentralAnalysis()}>Zamknij analizę</button>
        </div>
        ${!this.config.time_zone ? html`<p class="warning" role="alert">Ustaw time_zone, aby analizować historię.</p>` : ""}
        ${!zones.length ? html`<p class="warning" role="alert">Brak stref do analizy.</p>` : ""}
        ${this.centralHistoryLoading ? html`<p role="status">Pobieranie historii analizy…</p>` : ""}
        ${this.centralHistoryError ? html`<p class="error" role="alert">${this.centralHistoryError}</p>` : ""}
        ${data ? html`
          <small>${dateLabel(data.start)} – ${dateLabel(data.end)} · próbki co 15 minut</small>
          ${this.renderCentralChart(data)}
          ${!data.samples.some((sample) => finite(sample.mean)) ? html`<p class="warning" role="alert">Brak wspólnej historii temperatur wszystkich stref.</p>` : ""}
          ${!data.samples.some((sample) => finite(sample.outdoor)) ? html`<small class="warning">Brak historii temperatury zewnętrznej.</small>` : ""}
          ${!data.samples.some((sample) => finite(sample.demand)) ? html`<small class="warning">Brak historii procentów zaworów / demand. Skonfiguruj heating.zones.*.valve i rejestrowanie tych encji w HA.</small>` : ""}
          <h3>Porównanie zapisanych trybów</h3>
          <small>Średnie ważone czasem (odczyt obowiązuje do kolejnej próbki). Min/max to skrajne odczyty próbek zapisanych w danym trybie.
            Różnice względem harmonogramu w wybranym okresie.</small>
          <div class="central-table">
            <table>
              <thead><tr><th>Tryb / czas</th><th>Średnia stref</th><th>Min / max</th><th>Zmiana średniej / max</th><th>Zewnętrzna</th><th>Średnia sumy grzania</th><th>Pokrycie temp. / grzania / zewn.</th></tr></thead>
              <tbody>${rows.map((row) => html`<tr>
                <th>${row.label}<br><small>${(row.duration / 3600000).toFixed(1)} h</small></th>
                <td>${reading(row.mean)}</td><td>${reading(row.min)} / ${reading(row.max)}</td>
                <td>${row.mode !== "schedule" ? difference(row.mean, baseline?.mean) : "—"}
                  / ${row.mode !== "schedule" ? difference(row.max, baseline?.max) : "—"}</td>
                <td>${reading(row.outdoor)}</td><td>${finite(row.demand) ? `${row.demand.toFixed(1)}%` : t("Nieznana")}</td>
                <td>${coverage(row.temperatureDuration, row.duration)} / ${coverage(row.demandDuration, row.duration)} / ${coverage(row.outdoorDuration, row.duration)}</td>
              </tr>`)}</tbody>
            </table>
          </div>
          <details><summary>Dokładne okresy trybów</summary>
            <ul>${data.modes.map((period) => html`<li>${dateLabel(period.start)} – ${dateLabel(period.end)}:
              ${MODES().find(([key]) => key === period.mode)?.[1] || t("Nieznany")}</li>`)}</ul>
          </details>
        ` : ""}
        <small class="warning">Procenty zaworów i demand nie są mocą ani energią; suma może przekraczać 100% i obejmuje tylko skonfigurowane czujniki.
          Zmiany temperatury i zapotrzebowania nie dowodzą oszczędności kosztów: wpływa na nie także pogoda, czas trwania trybu i bezwładność instalacji.
          Do kosztów potrzebny jest licznik energii i taryfa.</small>
        <small>Historyczne statystyki temperatur wymagają odczytu wszystkich obecnie skonfigurowanych stref jednocześnie.
          Braki nie są zastępowane zerem ani bieżącym stanem. HA Recorder dostarcza odczyty czujników. Heating Manager zapisuje zmiany trybu od uruchomienia aplikacji.</small>
      </section>
    `;
  }

  render() {
    if (!this.hass || !this.config) return html``;
    const modeEntity = this.hass.application.state.connected ? {state:this.hass.application.state.mode} : null;
    const mode = modeEntity?.state;
    const allZones = Object.keys(this.zones);
    const displayedZones = this.visibleZones;
    const knownMode = MODES().some(([key]) => key === mode);
    const outdoor = this.outdoorReading;
    const suggestion = this.outdoorSuggestion;
    return html`
      <ha-card class=${this.config.white_background === true ? "white-background" : ""}>
        <div class="card">
          <div class="central-header">
            <h2>${this.config.title || t("Ogrzewanie")}</h2>
            <button type="button" class="central-collapse-toggle"
              aria-expanded=${String(!this.cardCollapsed)} aria-label=${`${this.cardCollapsed ? t("Rozwiń") : t("Zwiń")} ${this.config.title || t("Ogrzewanie")}`}
              title=${this.cardCollapsed ? t("Rozwiń kartę") : t("Zwiń kartę")}
              @click=${() => this.toggleCard()}>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d=${this.cardCollapsed ? "M 6 9 L 12 15 L 18 9" : "M 6 15 L 12 9 L 18 15"}></path></svg>
            </button>
          </div>
          <div class="card-content" ?hidden=${this.cardCollapsed}>
          ${!this.hass.application.state.automation.schedule ? html`<p class="warning">Sterowanie ogrzewaniem jest wstrzymane.</p>` : ""}
          ${this.canEditSchedule && this.centralSettings ? html`
            <section class="editor central-settings" aria-label="Ustawienia centralne">
            <h3>Ustawienia centralne</h3>
            <small>Ustawienia są zapisywane w Heating Manager. Sugestie nie zmieniają trybu automatycznie.</small>
            <small>${this.config.time_zone ? t("Strefa czasowa harmonogramu: {{0}}.", this.config.time_zone) : t("Nie skonfigurowano strefy czasowej harmonogramu. Ustaw time_zone, aby oznaczyć dzisiaj i bieżący czas.")}</small>
            <small>Cel jest obliczony i nie potwierdza wykonania komendy. Dane mogą być opóźnione.</small>
            <small class="warning">Kopię harmonogramu możesz pobrać w panelu Heating Manager.</small>
            ${SUGGESTION_FIELDS().map(([key, label, thresholdLabel]) => html`
              ${this.thresholdDraft[key].enabled === null ? html`
                <label>${label}
                  <select .value=${""} ?disabled=${this.busy}
                    @change=${(event) => { this.thresholdDraft[key].enabled = event.target.value === "true"; this.requestUpdate(); }}>
                    <option value="" disabled>Nieznane — wybierz stan</option>
                    <option value="true">Włączona</option>
                    <option value="false">Wyłączona</option>
                  </select>
                </label>` : html`
                <label class="history-toggle">
                  <input type="checkbox" ?checked=${this.thresholdDraft[key].enabled} ?disabled=${this.busy}
                    @change=${(event) => { this.thresholdDraft[key].enabled = event.target.checked; this.requestUpdate(); }}>
                  ${label}
                </label>`}
              <label>${thresholdLabel}
                <input type="number" step="any" .value=${this.thresholdDraft[key].threshold} ?disabled=${this.busy}
                  @input=${(event) => { this.thresholdDraft[key].threshold = event.target.value; this.requestUpdate(); }}>
              </label>
            `)}
            ${this.thresholdError ? html`<p class="error" role="alert">${this.thresholdError}</p>` : ""}
            ${this.centralSettingsHasChanges ? html`<small role="status">Masz niezapisane zmiany ustawień.</small>` : ""}
            <div class="row"><button class=${this.centralSettingsHasChanges ? "active" : ""}
              ?disabled=${this.busy} @click=${() => this.saveCentralSettings()}>Zapisz</button>
              <button ?disabled=${this.busy} @click=${() => this.toggleCentralSettings()}>Anuluj</button></div>
            </section>
          ` : ""}
          ${this.centralAnalysis ? this.renderCentralAnalysis() : ""}
          <div class="outdoor-summary">
            <div class="outdoor-current">Na zewnątrz: <strong>${temperature(outdoor.value, outdoor.unit, 1)}</strong></div>
            <div class="central-actions">
              <button class="edit-icon" aria-label="Analiza ogrzewania" title="Analiza ogrzewania"
                aria-expanded=${String(this.centralAnalysis)} @click=${() => this.toggleCentralAnalysis()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M 3 3 V 21 H 22 M 7 17 V 12 M 12 17 V 7 M 17 17 V 10"></path></svg>
              </button>
              ${this.canEditSchedule ? html`<button class="edit-icon" aria-label="Ustawienia centralne" title="Ustawienia centralne"
                aria-expanded=${String(this.centralSettings)} ?disabled=${this.busy}
                @click=${() => this.toggleCentralSettings()}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3"></circle><path d="M 10 2 H 14 L 14.5 4.1 L 16.2 4.8 L 18.1 3.7 L 20.3 5.9 L 19.2 7.8 L 19.9 9.5 L 22 10 V 14 L 19.9 14.5 L 19.2 16.2 L 20.3 18.1 L 18.1 20.3 L 16.2 19.2 L 14.5 19.9 L 14 22 H 10 L 9.5 19.9 L 7.8 19.2 L 5.9 20.3 L 3.7 18.1 L 4.8 16.2 L 4.1 14.5 L 2 14 V 10 L 4.1 9.5 L 4.8 7.8 L 3.7 5.9 L 5.9 3.7 L 7.8 4.8 L 9.5 4.1 Z"></path></svg>
              </button>` : ""}
            </div>
          </div>
          ${this.canEditSchedule && ["on", "off"].includes(this.helper?.state) &&
            SUGGESTION_FIELDS().some(([key]) => !validSuggestion(this.helper?.attributes?.suggestionSettings?.[key])) ? html`
            <small class="warning" role="alert">Ustawienia sugestii są niepełne lub nieprawidłowe. Sprawdź ustawienia centralne.</small>` : ""}
          ${suggestion ? html`<div class="outdoor-warning" role="status">
            <span>${suggestion === "warm" ? t("Na zewnątrz jest ciepło. Czy wyłączyć ogrzewanie?") : t("Na zewnątrz jest zimno. Czy włączyć harmonogram ogrzewania?")}</span>
            <button ?disabled=${this.busy || !this.canChangeMode} @click=${() => this.setMode(suggestion === "warm" ? "off" : "schedule")}>
              ${suggestion === "warm" ? t("Wyłącz ogrzewanie") : t("Włącz harmonogram")}
            </button>
          </div>` : ""}
          <div class="row modes" role="group" aria-label="Tryb ogrzewania">
            <span>Tryb:</span>
            ${MODES().map(([key, label]) => html`
              <button class="mode-button mode-icon ${mode === key ? "active" : ""}"
                aria-label=${label} title=${label} aria-pressed=${String(mode === key)}
                ?disabled=${this.busy || !this.canChangeMode || !modeEntity || ["unknown", "unavailable"].includes(mode)}
                @click=${() => this.setMode(key)}>${modeIcon(key)}<span>${label}</span></button>`)}
            ${!knownMode ? html`<span class="warning" role="status">${mode || t("nieznany")}</span>` : ""}
          </div>
          <label class="history-toggle"><input type="checkbox" ?checked=${this.showThermostatHistory}
            @change=${(event) => { this.showThermostatHistory = event.target.checked; this.requestUpdate(); }}>
            Pokaż też temperaturę termostatu na wykresach</label>
          <div class="day-selector" role="group" aria-label="Widok harmonogramu">
            <div class="weekday-buttons" role="group" aria-label="Dni tygodnia">
            ${DAYS().map(([day, label], index) => html`<button
              class="${!this.weekView && this.selectedDay === day ? "active" : ""} ${this.currentTime?.day === day ? "today" : ""}"
              aria-label="${label}${this.currentTime?.day === day ? t(" · dzisiaj") : ""}"
              title="${label}${this.currentTime?.day === day ? t(" · dzisiaj") : ""}"
              aria-current=${this.currentTime?.day === day ? "date" : "false"}
              aria-pressed=${String(!this.weekView && this.selectedDay === day)}
              ?disabled=${this.busy} @click=${() => this.selectDay(day)}>
              ${DAY_SHORT_LABELS()[index]}${this.currentTime?.day === day ? html`<span class="today-badge">dziś</span>` : ""}
            </button>`)}
            </div>
            <button class="week-button ${this.weekView ? "active" : ""}" aria-pressed=${String(this.weekView)} aria-label="Tydzień" title="Tydzień"
              ?disabled=${this.busy || !!this.draft}
              @click=${() => { this.weekView = true; this.requestUpdate(); }}>Tydzień</button>
          </div>
          ${this.draft ? html`<small>Podczas edycji wybierz dzień; widok tygodnia jest dostępny po zapisaniu lub anulowaniu.</small>` : ""}
          ${!this.draft && this.error ? html`<p class="error" role="alert">${this.error}</p>` : ""}
          ${!this.draft && this.message ? html`<p role="status">${this.message}</p>` : ""}
          ${this.draft && !Object.hasOwn(this.zones, this.draft.zone) ? html`
            <p class="warning" role="alert">Edytowana strefa jest niedostępna. Szkic pozostaje niezapisany.</p>
            <button ?disabled=${this.busy} @click=${() => { this.cancelGesture(); this.draft = null; this.error = ""; this.requestUpdate(); }}>Anuluj edycję</button>
          ` : ""}
          ${allZones.length ? html`
            <div class="zone-filters">
              <div class="zone-filter-controls">
                <span class="zone-filter-label">Filtruj strefy</span>
                <div class="zone-filter-switch" role="group" aria-label="Sposób filtrowania stref">
                  <button type="button" class=${this.zoneFilterMode === "text" ? "active" : ""}
                    aria-pressed=${String(this.zoneFilterMode === "text")}
                    @click=${() => { this.zoneFilterMode = "text"; this.requestUpdate(); }}>Tekst</button>
                  <button type="button" class=${this.zoneFilterMode === "pills" ? "active" : ""}
                    aria-label="Wybór stref" title="Wybór stref"
                    aria-pressed=${String(this.zoneFilterMode === "pills")}
                    @click=${() => { this.zoneFilterMode = "pills"; this.requestUpdate(); }}>
                    <svg class="zone-filter-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                      <rect x="2" y="5" width="9" height="6" rx="3"></rect>
                      <rect x="13" y="5" width="9" height="6" rx="3"></rect>
                      <rect x="2" y="14" width="13" height="6" rx="3"></rect>
                      <rect x="17" y="14" width="5" height="6" rx="2.5"></rect>
                    </svg>
                  </button>
                </div>
              </div>
                <button type="button" class="zone-filter-reset"
                  ?disabled=${this.busy || (!!this.draft && this.allZonesVisible)}
                  @click=${() => this.toggleAllZones()}>${this.allZonesVisible ? t("Ukryj wszystkie") : t("Pokaż wszystkie")}</button>
              ${this.zoneFilterMode === "text" ? html`<label class="zone-search">
                <span class="visually-hidden">Filtruj strefy</span>
                <input type="search" .value=${this.zoneSearch} placeholder="np. biuro, salon"
                  aria-label="Filtruj strefy, oddzielając hasła przecinkami"
                  @input=${(event) => { this.zoneSearch = event.target.value; this.requestUpdate(); }}>
              </label>` : html`<div class="zone-pills" role="group" aria-label="Widoczne strefy">
                ${allZones.map((zone) => html`<button type="button"
                  class="zone-pill ${this.hiddenZones.has(zone) ? "" : "active"}"
                  aria-pressed=${String(!this.hiddenZones.has(zone))}
                  ?disabled=${this.busy || this.draft?.zone === zone}
                  @click=${() => this.toggleZoneVisibility(zone)}>
                  ${this.zones[zone]?.name || ROOM_LABELS()[zone] || zone}
                </button>`)}
              </div>`}
            </div>
          ` : ""}
          ${displayedZones.length
            ? displayedZones.map((zone) => this.renderZone(zone, this.zones[zone]))
            : allZones.length
              ? html`<p>Brak stref pasujących do wyszukiwania lub wybranych filtrów.</p>`
              : html`<p>Stan stref jest niedostępny lub nie został jeszcze opublikowany.</p>`}
          </div>
        </div>
      </ha-card>
    `;
  }

  static get styles() {
    return css`
      .white-background {
        --ha-card-background: #fff;
        --card-background-color: #fff;
        --primary-text-color: #212121;
        --secondary-text-color: #666;
        --divider-color: #ccc;
        --secondary-background-color: #f3f3f3;
      }
      .card { padding: 16px; display: flex; flex-direction: column; gap: 12px; container-type: inline-size; }
      .card-content { display: flex; flex-direction: column; gap: 12px; }
      .card-content[hidden] { display: none; }
      h2, h3, p { margin: 0; }
      .row { display: flex; flex-wrap: wrap; gap: 8px; align-items: end; }
      .zone, .editor { display: flex; flex-direction: column; gap: 6px; padding: 12px; border: 1px solid var(--divider-color, #ccc); border-radius: 8px; }
      .zone-filters { display: flex; flex-direction: column; gap: 8px; }
      .zone-filter-controls, .zone-filter-switch { display: flex; gap: 6px; align-items: center; }
      .zone-filter-label { font-size: .85em; flex: 1; min-width: 0; }
      .zone-filter-switch { flex: 0 0 auto; }
      .zone-filter-switch button { display: inline-flex; align-items: center; justify-content: center; min-height: 30px; padding: 4px 8px; font-size: .8em; }
      .zone-filter-icon { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.5; }
      .zone-search input { width: 100%; }
      .zone-pills { display: flex; flex-wrap: wrap; gap: 6px; }
      .zone-pill { border-radius: 999px; padding: 5px 12px; font-size: .85em; }
      .zone-pill:not(.active) { opacity: .6; }
      .zone-filter-reset { align-self: flex-start; padding: 5px 10px; font-size: .85em; }
      .zone { gap: 12px; }
      .zone-preview { gap: 6px; padding: 8px; }
      div.zone-grouping { display: flex; flex-wrap: wrap; align-items: center; gap: 3px; }
      .grouping-days { display: inline-flex; border: 1px solid var(--divider-color, #aaa); border-radius: 5px; overflow: hidden; }
      .grouping-days .grouping-day { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 0; font-size: .65em; color: var(--secondary-text-color, #666); background: transparent; }
      .grouping-day:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: -2px; }
      .grouping-days .grouping-day.selected { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, white); font-weight: 600; }
      .zone-editing { background-color: rgba(127, 127, 127, .08); }
      .central-analysis { gap: 12px; min-width: 0; }
      .central-scrubber { width: 100%; }
      .central-table { overflow-x: auto; }
      .central-table table { width: 100%; border-collapse: collapse; font-size: .8em; }
      .central-table th, .central-table td { padding: 8px; text-align: left; border-bottom: 1px solid var(--divider-color, #ccc); }
      .central-chart svg { min-width: 650px; }
      .central-mean-line, .central-min-line, .central-max-line, .central-outdoor-line, .central-demand-line, .central-mode-line { fill: none; stroke-width: 2; }
      .central-mean-line { stroke: #18864b; stroke-width: 3; }
      .central-min-line { stroke: #7544b8; stroke-dasharray: 5 3; }
      .central-max-line { stroke: #d97706; stroke-dasharray: 5 3; }
      .central-outdoor-line { stroke: #1687d1; }
      .central-demand-line { stroke: #c23f72; }
      .central-mode-line { stroke: var(--primary-text-color, #333); stroke-width: 1.5; }
      .central-mode-change { stroke: var(--secondary-text-color, #666); stroke-width: 1; stroke-opacity: .35; stroke-dasharray: 3 5; }
      .central-mean-color { color: #18864b; }
      .central-min-color { color: #7544b8; }
      .central-max-color { color: #d97706; }
      .central-outdoor-color { color: #1687d1; }
      .central-demand-color { color: #c23f72; }
      .zone-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .activity-details { display: flex; flex-direction: column; align-items: center; gap: 2px; }
      .valve-reading { color: var(--secondary-text-color, #666); font-size: .7em; line-height: 1.1; white-space: nowrap; }
      .zone-status { display: flex; flex: 0 0 auto; align-items: center; gap: 8px; }
      .climate-activity { display: inline-flex; align-items: center; gap: 3px; color: var(--secondary-text-color, #666); font-size: .75em; white-space: nowrap; }
      .climate-activity.heating { color: var(--warning-color, #bd5b00); }
      .climate-activity svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      .central-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; container-type: inline-size; }
      .central-header h2 { flex: 1; min-width: 0; overflow-wrap: anywhere; }
      .central-collapse-toggle { display: inline-flex; flex: 0 0 36px; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 8px; border: 0; border-radius: 6px; background: transparent; color: var(--secondary-text-color, #666); cursor: pointer; }
      .central-collapse-toggle:hover { background: var(--secondary-background-color, #f3f3f3); }
      .central-collapse-toggle svg { width: 20px; height: 20px; flex: 0 0 20px; fill: none; stroke: currentColor; stroke-width: 2; }
      .central-collapse-toggle:focus-visible { outline: 2px solid var(--primary-color, #03a9f4); outline-offset: 3px; }
      .outdoor-summary { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .outdoor-current { min-width: 0; }
      .central-actions { display: flex; flex: 0 0 auto; align-items: center; gap: 4px; }
      .central-actions .edit-icon { flex: 0 0 36px; }
      @container (max-width: 360px) {
        .central-header h2 { font-size: 1.1rem; line-height: 1.3; }
      }
      .outdoor-warning { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; color: var(--warning-color, #a66300); }
      .zone-title { display: flex; align-items: center; gap: 4px; min-width: 0; }
      .modes { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); align-items: stretch; gap: 5px; }
      .modes > span { grid-column: 1 / -1; font-size: .8em; }
      .mode-button { display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; min-width: 0; min-height: 40px; padding: 4px 2px; }
      .mode-button span { font-size: .65em; line-height: 1.2; overflow-wrap: anywhere; }
      .mode-icon svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      .zone-mode { flex: 0 0 auto; color: var(--secondary-text-color, #666); }
      .view-switch { display: flex; gap: 4px; }
      .view-switch button { padding: 5px 9px; font-size: .85em; }
      .day-selector { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
      .weekday-buttons { display: flex; flex-wrap: wrap; gap: 3px; padding: 3px; border-radius: 8px; background: var(--secondary-background-color, #f3f3f3); }
      .day-selector button { flex: 0 0 28px; width: 28px; box-sizing: border-box; min-width: 0; height: 34px; padding: 3px 1px; font-size: .7em; position: relative; display: flex; flex-direction: column; align-items: center; justify-content: center; }
      .day-selector .week-button { flex-basis: 54px; width: 54px; }
      .day-selector button.today { border: 2px solid var(--primary-color, #03a9f4); font-weight: 600; }
      .day-selector button .today-badge { display: block; padding: 1px 3px; margin-top: 2px; border-radius: 3px; font-size: .6em; line-height: 1.1; background: var(--primary-color, #03a9f4); color: var(--text-primary-color, white); }
      .day-selector button.today.active { border-color: var(--primary-text-color, #333); }
      .day-selector button.active .today-badge { background: var(--card-background-color, white); color: var(--primary-text-color, #333); }
      .zone-override-actions { display: flex; flex-wrap: wrap; gap: 5px; }
      .zone-override-actions button { min-height: 32px; font-size: .83em; }
      .zone-override-state { margin: 0; font-size: .87em; }
      .zone-override-state small { display: block; }
      .zone-metrics { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
      .room-preview { display: inline-flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: 0; border: 0; background: transparent; user-select: none; -webkit-user-select: none; }
      .thermostat-preview { color: var(--secondary-text-color, #666); font-size: .7em; line-height: 1.1; }
      .zone-metric { display: inline-flex; flex-direction: column; gap: 2px; padding: 4px 8px; background: var(--secondary-background-color, #f3f3f3); border-radius: 6px; }
      .metric-label { color: var(--secondary-text-color, #666); font-size: .7em; line-height: 1.1; white-space: nowrap; }
      .metric-value { display: inline-flex; align-items: center; gap: 6px; }
      .zone-metric svg { flex: 0 0 20px; width: 20px; height: 20px; fill: none; stroke: var(--secondary-text-color, #666); stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      .zone-metrics strong { font-size: 1em; }
      .metric-arrow { align-self: flex-end; margin-bottom: 4px; color: var(--secondary-text-color, #666); font-size: 1.2em; }
      .mode-detail { padding: 6px 10px; border-left: 3px solid var(--primary-color, #03a9f4); background: var(--secondary-background-color, #f3f3f3); border-radius: 6px; font-size: .9em; }
      .mode-detail summary { display: flex; align-items: center; gap: 8px; cursor: pointer; list-style: none; }
      .mode-detail summary::-webkit-details-marker { display: none; }
      .mode-help { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; color: var(--secondary-text-color, #666); }
      .mode-help svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      .mode-detail summary:hover .mode-help, .mode-detail summary:focus-visible .mode-help { background: var(--secondary-background-color, #e5e5e5); color: var(--primary-color, #03a9f4); }
      .mode-detail[open] .mode-help { color: var(--primary-color, #03a9f4); }
      .mode-detail-content { display: flex; flex-direction: column; gap: 4px; padding-top: 6px; }
      .visually-hidden { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap; border: 0; }
      label { display: flex; flex-direction: column; gap: 4px; }
      button, select, input { font: inherit; color: var(--primary-text-color); background: var(--card-background-color, white); border: 1px solid var(--divider-color, #aaa); border-radius: 6px; padding: 8px; }
      button { cursor: pointer; }
      button:disabled, select:disabled, input:disabled { opacity: .5; cursor: default; }
      button.active { background: var(--primary-color, #03a9f4); color: var(--text-primary-color, white); }
      .edit-icon { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; padding: 8px; border: 0; background: transparent; color: var(--secondary-text-color, #666); }
      .edit-icon:hover:not(:disabled) { color: var(--primary-color, #03a9f4); }
      .edit-icon svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
      input { width: 110px; box-sizing: border-box; }
      .chart { width: 100%; overflow-x: auto; padding-top: 12px; box-sizing: border-box; }
      svg { display: block; width: 100%; height: auto; overflow: visible; }
      .chart-preview { padding-top: 6px; }
      .chart-preview svg { max-width: 560px; }
      .chart-zoomed svg { width: 200%; max-width: none; }
      .chart-day { fill: rgba(245, 180, 60, .08); pointer-events: none; }
      .chart-night { fill: rgba(75, 110, 185, .14); pointer-events: none; }
      .ramp-forecast { fill: none; stroke: #7544b8; stroke-width: 2.5; stroke-dasharray: 4 4; pointer-events: none; }
      .ramp-recommended-forecast { fill: none; stroke: #18864b; stroke-width: 3; pointer-events: none; }
      .ramp-plan { stroke: #18864b; stroke-width: 2; stroke-dasharray: 7 4; pointer-events: none; }
      .ramp-recommendation-line { stroke: #18864b; stroke-width: 1.5; stroke-dasharray: 3 3; pointer-events: none; }
      .ramp-recommendation-point { fill: #18864b; stroke: var(--card-background-color, white); stroke-width: 2; pointer-events: none; }
      .setpoint-history-line { fill: none; stroke: #d97706; stroke-width: 3; stroke-linejoin: round; pointer-events: none; }
      .setpoint-history-point { fill: #d97706; pointer-events: none; }
      .history-line { fill: none; stroke: var(--secondary-text-color, #666); stroke-width: 3; stroke-opacity: .65; stroke-linejoin: round; pointer-events: none; }
      .history-point { fill: var(--secondary-text-color, #666); fill-opacity: .65; pointer-events: none; }
      .thermostat-history-line { fill: none; stroke: var(--primary-color, #03a9f4); stroke-width: 3; stroke-dasharray: 6 4; stroke-opacity: .8; stroke-linejoin: round; pointer-events: none; }
      .thermostat-history-point { fill: var(--primary-color, #03a9f4); pointer-events: none; }
      .outdoor-history-line { fill: none; stroke: #1687d1; stroke-width: 2.5; stroke-opacity: .5; stroke-linejoin: round; pointer-events: none; }
      .outdoor-history-point { fill: #1687d1; fill-opacity: .5; pointer-events: none; }
      .outdoor-axis-label { fill: var(--primary-text-color, #111); font-size: 13px; }
      .history-toggle { flex-direction: row; align-items: center; gap: 6px; font-size: .85em; }
      .history-toggle input { width: auto; }
      .zoom-controls { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
      .editable-chart { touch-action: none; user-select: none; cursor: crosshair; }
      .edit-handle { fill: var(--card-background-color, white); stroke: var(--primary-color, #03a9f4); stroke-width: 3; cursor: grab; }
      .edit-handle:active { cursor: grabbing; }
      .point-time, .point-temperature { font-size: 13px; font-weight: 600; pointer-events: none; paint-order: stroke; stroke: var(--card-background-color, white); stroke-width: 3px; stroke-linejoin: round; }
      .point-time { fill: var(--secondary-text-color, #666); }
      .point-temperature { fill: var(--primary-color, #03a9f4); }
      .delete-point { cursor: pointer; }
      .delete-point circle { fill: var(--card-background-color, white); stroke: var(--error-color, #b00020); stroke-width: 2; }
      .delete-point path { fill: none; stroke: var(--error-color, #b00020); stroke-width: 2; pointer-events: none; }
      .delete-point:focus { outline: none; }
      .delete-point:focus circle { stroke-width: 4; }
      .delete-point[aria-disabled="true"] { opacity: .5; cursor: default; }
      .axis-label { fill: var(--secondary-text-color, #666); font-size: 13px; }
      .grid-line { stroke: var(--divider-color, #ccc); stroke-width: 1; }
      .step-line { stroke: var(--secondary-text-color, #777); stroke-width: 2; }
      .temperature-line { stroke-width: 5; stroke-linecap: round; }
      .baseline-line { stroke-width: 2; stroke-dasharray: 6 4; }
      .adjustment-up { fill: #ef7c27; fill-opacity: .18; }
      .adjustment-down { fill: #1687d1; fill-opacity: .18; }
      .adjusted-step { stroke-width: 2.5; }
      .now-line { stroke: var(--primary-text-color, #333); stroke-width: 1.5; stroke-dasharray: 4 4; }
      .target-point { fill: var(--card-background-color, white); stroke: var(--primary-text-color, #222); stroke-width: 2; }
      .target-inner { fill: var(--primary-text-color, #222); }
      .chart-key { display: flex; flex-wrap: wrap; gap: 12px; font-size: .8em; color: var(--secondary-text-color, #666); }
      .preview-legend-toggle { display: inline-flex; align-items: center; gap: 5px; align-self: flex-start; padding: 4px 8px; font-size: .75em; }
      .preview-legend-toggle svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; }
      .preview-legend { gap: 6px; }
      .preview-legend button { display: inline-flex; align-items: center; gap: 5px; padding: 5px 8px; font-size: inherit; }
      .preview-legend button.legend-hidden { opacity: .45; filter: grayscale(1); text-decoration: line-through; }
      .central-mean-key, .central-min-key, .central-max-key, .central-demand-key, .central-mode-key { display: inline-block; width: 18px; height: 0; border-top: 3px solid; }
      .central-mean-key { border-color: #18864b; }
      .central-min-key { border-color: #7544b8; }
      .central-max-key { border-color: #d97706; }
      .central-demand-key { border-color: #c23f72; }
      .central-mode-key { border-color: var(--primary-text-color, #333); }
      .ramp-analysis { display: flex; flex-direction: column; gap: 8px; padding: 10px; border: 1px solid var(--divider-color, #ccc); border-radius: 8px; }
      .ramp-results { display: flex; flex-direction: column; gap: 8px; margin: 0; padding-left: 22px; }
      .ramp-results li { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; }
      .ramp-results li.warning { color: var(--warning-color, #a66300); }
      .comparison { font-size: .85em; }
      .comparison summary { cursor: pointer; }
      .comparison ul { max-height: 180px; overflow: auto; margin: 8px 0 0; padding-left: 20px; }
      .point-list summary, .templates summary, .copy-schedule summary, .settings summary { cursor: pointer; }
      .settings-content, .group-conflicts { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding-top: 8px; }
      .repair-settings { flex-direction: row; align-items: center; }
      .repair-settings input { width: auto; }
      .copy-controls { display: flex; align-items: end; flex-wrap: wrap; gap: 8px; margin: 8px 0; }
      .point-list .point, .point-list .row { margin-top: 8px; }
      .template-content { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; }
      .target-key { display: inline-block; width: 7px; height: 7px; border: 2px solid var(--primary-text-color, #222); border-radius: 50%; vertical-align: middle; }
      .history-key { display: inline-block; width: 15px; border-top: 2px solid var(--secondary-text-color, #666); vertical-align: middle; }
      .thermostat-history-key { display: inline-block; width: 15px; border-top: 2px dashed var(--primary-color, #03a9f4); vertical-align: middle; }
      .outdoor-history-key { display: inline-block; width: 15px; border-top: 2px solid #1687d1; opacity: .5; vertical-align: middle; }
      .setpoint-history-key { display: inline-block; width: 15px; border-top: 2px solid #d97706; vertical-align: middle; }
      .ramp-forecast-key { display: inline-block; width: 15px; border-top: 2px dashed #7544b8; vertical-align: middle; }
      .ramp-recommended-key { display: inline-block; width: 15px; border-top: 2px solid #18864b; vertical-align: middle; }
      .legend { display: flex; gap: 8px; align-items: center; font-size: .8em; color: var(--secondary-text-color, #666); }
      .legend-gradient { flex: 1; height: 6px; border-radius: 6px; background: linear-gradient(to right, hsl(210, 80%, 48%), hsl(100, 80%, 48%), hsl(40, 80%, 48%), hsl(0, 80%, 48%)); }
      .point { padding: 10px; border-radius: 6px; background: var(--secondary-background-color, #f3f3f3); }
      .point-heading { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
      .point-controls { display: flex; align-items: end; flex-wrap: wrap; gap: 12px; }
      .boundary { flex: 1; min-width: 140px; }
      .boundary input { width: 100%; padding: 0; accent-color: var(--primary-color, #03a9f4); }
      .remove { padding: 4px 8px; }
      small { color: var(--secondary-text-color, #666); }
      .warning { color: var(--warning-color, #a66300); }
      .error { color: var(--error-color, #b00020); }
    `;
  }
}

customElements.define("heating-manager-heating-schedule-view", HeatingSchedule);
export { HeatingSchedule };
