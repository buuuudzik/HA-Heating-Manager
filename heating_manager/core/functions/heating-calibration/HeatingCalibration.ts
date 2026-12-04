import { getEntityState } from "../../libs/entities";
import { createLogger } from "../../libs/logging";
import { dispatchScriptEvent, isRecord } from "../../libs/scriptCommands";
import type { ScriptEvent } from "../../types/functionNode";
import type {
  CalibrationCommand,
  CalibrationStore,
  HeatingCalibrationConfig,
  HeatingCalibrationState,
  HeatingCalibrationZone,
  TemperatureStalePeriod,
} from "./types";

const TEMPERATURE_STALE_THRESHOLDS: {
  period: TemperatureStalePeriod;
  durationMs: number;
}[] = [
  { period: "4h", durationMs: 4 * 60 * 60_000 },
  { period: "1d", durationMs: 24 * 60 * 60_000 },
  { period: "1w", durationMs: 7 * 24 * 60 * 60_000 },
  { period: "1mo", durationMs: 30 * 24 * 60 * 60_000 },
];

const numeric = (value: unknown): number | undefined => {
  if (typeof value !== "number" &&
      (typeof value !== "string" || value.trim() === "")) return undefined;
  const result = Number(value);
  return Number.isFinite(result) ? result : undefined;
};

export class HeatingCalibration {
  constructor(
    private readonly config: HeatingCalibrationConfig,
    private readonly now: () => number = Date.now,
    private readonly store: CalibrationStore = new Map<string, HeatingCalibrationState>(),
  ) {
    const { intervalMinutes, retryIntervalSeconds, maxAttempts, minOffset, maxOffset } = config.settings;
    if (!Number.isFinite(intervalMinutes) || intervalMinutes <= 0 ||
        !Number.isFinite(retryIntervalSeconds) || retryIntervalSeconds <= 0 ||
        !Number.isInteger(maxAttempts) || maxAttempts < 1 ||
        !Number.isFinite(minOffset) || !Number.isFinite(maxOffset) ||
        minOffset > maxOffset) {
      throw new Error("[heating-calibration] Niepoprawne ustawienia kalibracji");
    }
  }

  onEvent(event: ScriptEvent): CalibrationCommand[] {
    return dispatchScriptEvent(event, "heating-calibration", {
      schedule: () => this.evaluateZones(this.config.zones),
      stateChanged: (input) => this.evaluateZones(this.config.zones.filter((zone) =>
        [zone.entityId, zone.remoteTempEntityId, zone.calibrationEntityId]
          .includes(input.payload.entity_id))),
      ignored: () => [],
    });
  }

  private evaluateZones(zones: HeatingCalibrationZone[]): CalibrationCommand[] {
    return zones.reduce<CalibrationCommand[]>((commands, zone) =>
      commands.concat(this.evaluate(zone)), []);
  }

  private evaluate(zone: HeatingCalibrationZone): CalibrationCommand[] {
    const now = this.now();
    const key = `heatingCalibration.zone.${zone.calibrationEntityId}`;
    const previous = this.store.get(key);
    const state: HeatingCalibrationState = {
      ...zone,
      evaluatedAt: now,
      status: "invalid_data",
      lastSentAt: isRecord(previous) ? numeric(previous.lastSentAt) : undefined,
      lastSentOffset: isRecord(previous) ? numeric(previous.lastSentOffset) : undefined,
      pendingAttempts: isRecord(previous) ? numeric(previous.pendingAttempts) : undefined,
      controlStatus: isRecord(previous) &&
        (previous.controlStatus === "error" || previous.controlStatus === "pending" ||
          previous.controlStatus === "ok") ? previous.controlStatus : undefined,
      controlError: isRecord(previous) && typeof previous.controlError === "string"
        ? previous.controlError : undefined,
      temperatureLastChangedAt: isRecord(previous)
        ? numeric(previous.temperatureLastChangedAt) : undefined,
      temperatureStalePeriods: isRecord(previous) &&
        Array.isArray(previous.temperatureStalePeriods)
        ? previous.temperatureStalePeriods.filter((period): period is TemperatureStalePeriod =>
          TEMPERATURE_STALE_THRESHOLDS.some((threshold) => threshold.period === period))
        : [],
    };
    const finish = (status: HeatingCalibrationState["status"], reason?: string): CalibrationCommand[] => {
      state.status = status;
      state.reason = reason;
      this.store.set(key, state);
      if (reason) console.warn(`[heating-calibration] ${zone.name}: ${reason}`);
      return [];
    };
    const valve: unknown = getEntityState(zone.entityId);
    const sensor: unknown = getEntityState(zone.remoteTempEntityId);
    const calibration: unknown = getEntityState(zone.calibrationEntityId);

    state.correctedTemp = isRecord(valve) &&
      valve.state !== "unknown" && valve.state !== "unavailable" &&
      isRecord(valve.attributes)
      ? numeric(valve.attributes.current_temperature) : undefined;
    state.realTemp = isRecord(sensor) ? numeric(sensor.state) : undefined;
    state.offsetTemp = isRecord(calibration) ? numeric(calibration.state) : undefined;
    const changedAt = isRecord(calibration) && typeof calibration.last_changed === "string"
      ? Date.parse(calibration.last_changed) : NaN;
    state.offsetChangedAt = Number.isFinite(changedAt) ? changedAt : undefined;
    this.updateTemperatureHealth(state, previous, state.correctedTemp, now);

    if (!isRecord(valve) || !isRecord(valve.attributes) ||
        valve.state === "unknown" || valve.state === "unavailable" ||
        !isRecord(sensor) || !isRecord(calibration)) {
      return finish("invalid_data", "brak dostepnych encji; pomijam kalibracje");
    }
    const { correctedTemp, realTemp, offsetTemp } = state;
    if (correctedTemp === undefined || realTemp === undefined ||
        offsetTemp === undefined || !Number.isFinite(changedAt) || changedAt > now) {
      return finish("invalid_data", "niepoprawna temperatura, offset lub last_changed; pomijam kalibracje");
    }

    const rawTemp = correctedTemp - offsetTemp;
    const value = Math.floor(realTemp - rawTemp);
    state.rawTemp = rawTemp;
    state.desiredOffset = value;
    const intervalMs = this.config.settings.intervalMinutes * 60_000;
    if (state.lastSentOffset === offsetTemp) {
      state.pendingAttempts = 0;
      state.controlStatus = "ok";
      state.controlError = undefined;
      state.nextAllowedAt = Math.max(state.lastSentAt ?? changedAt, changedAt) + intervalMs;
    }
    if (value === offsetTemp) {
      state.pendingAttempts = 0;
      state.controlStatus = "ok";
      state.controlError = undefined;
      return finish(state.lastSentOffset === offsetTemp ? "confirmed" : "unchanged");
    }

    const attributes = isRecord(calibration.attributes) ? calibration.attributes : {};
    const min = attributes.min === undefined ? this.config.settings.minOffset : numeric(attributes.min);
    const max = attributes.max === undefined ? this.config.settings.maxOffset : numeric(attributes.max);
    const step = attributes.step === undefined ? 1 : numeric(attributes.step);
    if (min === undefined || max === undefined || step === undefined || step <= 0 || min > max) {
      return finish("invalid_data", "niepoprawne ograniczenia encji kalibracji (min/max/step)");
    }
    const steps = (value - min) / step;
    if (!Number.isFinite(value) || value < Math.max(min, this.config.settings.minOffset) ||
        value > Math.min(max, this.config.settings.maxOffset) ||
        Math.abs(steps - Math.round(steps)) > 1e-6) {
      return finish("out_of_range", `wyliczony offset ${value} nie miesci sie w zakresie lub kroku kalibracji`);
    }
    const samePendingValue = state.lastSentOffset === value &&
      (state.pendingAttempts ?? 0) > 0;
    const newTargetAfterError = state.controlStatus === "error" &&
      state.lastSentOffset !== value;
    const retryIntervalMs = this.config.settings.retryIntervalSeconds * 1000;
    const retryDueAt = (state.lastSentAt ?? changedAt) + retryIntervalMs;
    if (samePendingValue && (state.pendingAttempts ?? 0) >= this.config.settings.maxAttempts) {
      if (now < retryDueAt) {
        state.nextAllowedAt = retryDueAt;
        return finish("cooldown");
      }
      const error = `brak potwierdzenia zmiany offsetu ${value} po ${state.pendingAttempts} probach`;
      const shouldWarn = state.controlStatus !== "error";
      state.controlStatus = "error";
      state.controlError = error;
      state.nextAllowedAt = undefined;
      const result = finish("error", shouldWarn ? error : undefined);
      return result;
    }
    const canRetry = samePendingValue &&
      (state.pendingAttempts ?? 0) < this.config.settings.maxAttempts &&
      now >= retryDueAt;
    const normalNextAt = Math.max(state.lastSentAt ?? changedAt, changedAt) + intervalMs;
    if (!canRetry && !newTargetAfterError && now < normalNextAt) {
      state.nextAllowedAt = samePendingValue &&
        (state.pendingAttempts ?? 0) < this.config.settings.maxAttempts
        ? retryDueAt : normalNextAt;
      return finish("cooldown");
    }

    state.lastSentAt = now;
    state.pendingAttempts = canRetry ? (state.pendingAttempts ?? 0) + 1 : 1;
    state.nextAllowedAt = now + retryIntervalMs;
    state.lastSentOffset = value;
    state.controlStatus = "pending";
    state.controlError = undefined;
    finish("command_sent");
    createLogger(this.config.settings.logging, "HeatingCalibration")({
      zone: zone.name, correctedTemp, offsetTemp, rawTemp, realTemp, value,
    });
    return [{
      topic: "command",
      payload: {
        action: "number.set_value",
        data: { entity_id: zone.calibrationEntityId, value },
      },
    }];
  }

  private updateTemperatureHealth(
    state: HeatingCalibrationState,
    previous: unknown,
    temperature: number | undefined,
    now: number,
  ): void {
    const previousState = isRecord(previous) ? previous : {};
    let lastChangedAt = numeric(previousState.temperatureLastChangedAt);
    let stalePeriods = Array.isArray(previousState.temperatureStalePeriods)
      ? previousState.temperatureStalePeriods.filter((period): period is TemperatureStalePeriod =>
        TEMPERATURE_STALE_THRESHOLDS.some((threshold) => threshold.period === period))
      : [];
    const previousTemperature = numeric(previousState.temperatureLastValue);

    if (temperature === undefined) {
      state.temperatureStatus = "unavailable";
      state.temperatureLastValue = previousTemperature;
      state.temperatureLastChangedAt = lastChangedAt;
      state.temperatureStalePeriods = stalePeriods;
      return;
    }
    if (lastChangedAt === undefined || previousTemperature === undefined ||
        previousTemperature !== temperature) {
      lastChangedAt = now;
      stalePeriods = [];
    }

    const unchangedFor = now - lastChangedAt;
    for (const { period, durationMs } of TEMPERATURE_STALE_THRESHOLDS) {
      if (unchangedFor < durationMs || stalePeriods.includes(period)) continue;
      stalePeriods.push(period);
      console.warn(
        `[heating-calibration] ${state.name}: temperatura glowicy nie zmienia sie od ${period}; mozliwy problem z czujnikiem lub glowica`,
      );
    }

    state.temperatureLastChangedAt = lastChangedAt;
    state.temperatureLastValue = temperature;
    state.temperatureStalePeriods = stalePeriods;
    state.temperatureStatus = stalePeriods.length ? "stale" : "changing";
  }
}
