import {
  getEntityAttribute,
  getEntityState,
  getEntityStateValue,
} from "../../libs/entities";
import {
  isScheduleEvent,
  isStateChangedEvent,
} from "../../libs/functions";
import type {
  HeatingCommand,
  HeatingConfig,
  HeatingContext,
  HeatingDecision,
  HeatingMode,
  HeatingPowerCommand,
  HeatingResult,
  HeatingState,
  HeatingZone,
  LastHeatingCommand,
  ScheduleAttribute,
  ScheduleDay,
  ScheduleGrouping,
  ScheduleStateCommand,
} from "./types";
import { SCRIPT_COMMAND_EVENT, type StateChangedEvent } from "../../types/functionNode";
import { dispatchScriptEvent, isRecord } from "../../libs/scriptCommands";

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DEFAULT_TEMPERATURE = 20;
export const COMMAND_RETRY_MS = 15 * 60 * 1000;
export const COMMAND_OUTPUTS = 9;
export const CONTEXT_KEY = "heatingSchedule";
const TEMPERATURE_TOLERANCE = 0.05;
const GROUPINGS: ScheduleGrouping[] = ["individual", "weekdays", "weekend", "weekdays_weekend", "week"];

const numericValue = (value: unknown): number | null => {
  if (typeof value !== "number" && (typeof value !== "string" || value.trim() === "")) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

export type StateStore = {
  get: (key: string) => unknown;
  set: (key: string, value: HeatingContext) => void;
};

export const createMemoryStore = (): StateStore => {
  const data: Record<string, HeatingContext> = {};
  return {
    get: (key) => data[key],
    set: (key, value) => { data[key] = value; },
  };
};

export class HeatingSchedule {
  constructor(
    private config: HeatingConfig,
    private now: () => number = Date.now,
    private store: StateStore = createMemoryStore(),
    private timeZone?: string,
  ) {}

  onEvent(event: unknown, startup = false): HeatingResult {
    const command = isRecord(event) && (event.topic === SCRIPT_COMMAND_EVENT ||
      (isRecord(event.payload) && event.payload.event_type === SCRIPT_COMMAND_EVENT));
    if (!command && !isScheduleEvent(event) && !isStateChangedEvent(event)) {
      if (startup) return this.evaluate(true);
      const previous = this.store.get(CONTEXT_KEY) as HeatingContext | undefined;
      return previous?.deferredZones?.length ? this.evaluate() : { commands: [] };
    }
    return dispatchScriptEvent(event, "heating-schedule", {
      schedule: () => this.evaluate(startup),
      stateChanged: (input) => this.onStateChangedEvent(input, startup),
      ignored: () => ({ commands: [] }),
    });
  }

  private onStateChangedEvent(event: StateChangedEvent, startup: boolean): HeatingResult {
    if (startup) return this.evaluate(true);
    if (!this.config.entitiesIndex[event.payload.entity_id]) {
      const previous = this.store.get(CONTEXT_KEY) as HeatingContext | undefined;
      return previous?.deferredZones?.length ? this.evaluate() : { commands: [] };
    }
    return this.evaluate();
  }

  evaluate(startup = false): HeatingResult {
    const now = this.now();
    const previousContext = this.store.get(CONTEXT_KEY) as HeatingContext | undefined;
    const lastCommands = { ...previousContext?.lastCommands };
    const powerCommands = { ...previousContext?.powerCommands };
    const previousDeferred = previousContext?.deferredZones ?? [];
    const startupPending = new Set(startup
      ? this.config.zones.map((zone) => zone.key)
      : previousContext?.startupPendingZones ?? []);
    const modeValue = getEntityStateValue(this.config.entities.mode);
    const mode = this.mode();
    const summary: HeatingContext["summary"] = {
      evaluatedAt: now,
      mode: typeof modeValue === "string" ? modeValue : null,
      zones: {},
    };
    const zoneMode = (zone: HeatingZone) => mode === "off" ? mode : this.config.zoneModes?.[zone.key] ?? mode;
    const wantsPowerOff = mode === "off" || this.config.zones.some((zone) => zoneMode(zone) === "off");
    const entity = getEntityState(this.config.entities.state);
    const helperAvailable = entity && (entity.state === "on" || entity.state === "off");
    if (!helperAvailable) {
      summary.error = `Pomocnik ${this.config.entities.state} nie istnieje lub jest niedostępny`;
      this.log(summary.error);
      if (!wantsPowerOff) {
        this.store.set(CONTEXT_KEY, { lastCommands, powerCommands, deferredZones: previousDeferred, startupPendingZones: [...startupPending], summary });
        return { commands: [] };
      }
    }
    const storedSchedule = getEntityAttribute(
      this.config.entities.state,
      "schedule",
    );
    const previous = getEntityAttribute(this.config.entities.state, "heating");
    const mayRestore = mode && mode !== "off" &&
      (Object.values(powerCommands).some((power) => power.restoreRequired) ||
       (this.isRecord(previous) && (previous.mode === "off" ||
         (this.isRecord(previous.zones) && Object.values(previous.zones).some(
           (zone) => this.isRecord(zone) && zone.restoreRequired === true,
         )))));
    const missingSchedule = storedSchedule === undefined;
    const invalidSchedule = !missingSchedule && !this.isScheduleAttribute(storedSchedule);
    if (invalidSchedule) {
      summary.error = "Nieprawidłowy atrybut schedule; nie zastępuję istniejących danych";
      this.log(summary.error);
      if (!wantsPowerOff && !mayRestore) {
        this.store.set(CONTEXT_KEY, { lastCommands, powerCommands, deferredZones: previousDeferred, startupPendingZones: [...startupPending], summary });
        return { commands: [] };
      }
    }
    const { schedule, changed: scheduleChanged } = this.completeSchedule(
      missingSchedule || invalidSchedule ? {} : storedSchedule,
    );
    const storedSettings = getEntityAttribute(this.config.entities.state, "zoneSettings");
    const invalidSettings = storedSettings !== undefined && !this.isRecord(storedSettings);
    if (invalidSettings) {
      summary.error = "Nieprawidłowy atrybut zoneSettings; nie zastępuję istniejących danych";
      this.log(summary.error);
      if (!wantsPowerOff && !mayRestore) {
        this.store.set(CONTEXT_KEY, { lastCommands, powerCommands, deferredZones: previousDeferred, startupPendingZones: [...startupPending], summary });
        return { commands: [] };
      }
    }
    const { zoneSettings, changed: settingsChanged } = this.completeSettings(
      invalidSettings ? {} : storedSettings ?? {},
    );
    const storedSuggestions = getEntityAttribute(this.config.entities.state, "suggestionSettings");
    const { suggestions, changed: suggestionsChanged } = this.completeSuggestionSettings(storedSuggestions);

    const outdoor = this.sensorReading(this.config.entities.outdoorTemperature);
    const heating: HeatingState = {
      mode: typeof modeValue === "string" ? modeValue : null,
      outdoorTemperature: outdoor,
      zones: {},
    };
    const date = new Date(now);
    const parts = this.timeZone ? Object.fromEntries(new Intl.DateTimeFormat("en-US", {
      timeZone: this.timeZone, weekday: "short", hour: "numeric", minute: "numeric", hourCycle: "h23",
    }).formatToParts(date).map(({ type, value }) => [type, value])) : null;
    const day = parts ? parts.weekday.toLowerCase() : DAYS[date.getDay()];
    const slot = parts ? Math.floor((Number(parts.hour) * 60 + Number(parts.minute)) / 15)
      : Math.floor((date.getHours() * 60 + date.getMinutes()) / 15);
    const commands: HeatingCommand[] = [];
    const deferredZones: string[] = [];
    const zoneByKey = new Map(this.config.zones.map((zone) => [zone.key, zone]));
    const priority: HeatingZone[] = [];
    previousDeferred.forEach((key) => {
      const zone = zoneByKey.get(key);
      if (zone) priority.push(zone);
    });
    const priorityKeys = new Set(priority.map((zone) => zone.key));
    const zones = [...priority, ...this.config.zones.filter((zone) => !priorityKeys.has(zone.key))];
    const send = (zone: HeatingZone, command: HeatingCommand): boolean => {
      if (commands.length >= COMMAND_OUTPUTS) {
        deferredZones.push(zone.key);
        return false;
      }
      commands.push(command);
      return true;
    };
    zones.forEach((zone) => {
      const effectiveMode = zoneMode(zone);
      const settings = zoneSettings[zone.key];
      const validSettings = this.isRecord(settings) ? settings : null;
      const target = effectiveMode && effectiveMode !== "off" && validSettings && !invalidSchedule && !invalidSettings
        ? this.targetTemperature(zone, validSettings, effectiveMode, schedule, day, slot)
        : undefined;
      const value = getEntityAttribute(zone.climate, "temperature");
      const current = numericValue(value);
      const stateValue = getEntityStateValue(zone.climate);
      const climateState = typeof stateValue === "string" ? stateValue : null;
      const climateAvailable = climateState !== null && climateState !== "unknown" && climateState !== "unavailable";
      const startupCheck = startupPending.has(zone.key);
      const sensorValue = zone.temperatureSensor
        ? getEntityStateValue(zone.temperatureSensor)
        : undefined;
      const unit = zone.temperatureSensor
        ? getEntityAttribute(zone.temperatureSensor, "unit_of_measurement")
        : undefined;
      const valve = this.sensorReading(zone.valveSensor?.entity);
      heating.zones[zone.key] = {
        name: zone.name,
        mode: effectiveMode ?? null,
        climate: zone.climate,
        temperatureSensor: zone.temperatureSensor ?? null,
        temperatureSensorState: typeof sensorValue === "string" ? sensorValue
          : typeof sensorValue === "number" && Number.isFinite(sensorValue) ? String(sensorValue) : null,
        currentTemperature: numericValue(sensorValue),
        temperatureUnit: typeof unit === "string" && unit.trim() ? unit : null,
        valve: {
          entity: valve.entity,
          kind: zone.valveSensor?.kind ?? null,
          state: valve.state,
          value: valve.temperature,
          unit: valve.unit,
        },
        settings: validSettings ? { ...validSettings } : null,
        targetTemperature: target ?? null,
        currentSetpoint: current,
        climateState,
        powerStatus: climateState === "off" ? "off"
          : climateState && climateState !== "unknown" && climateState !== "unavailable" ? "on" : "unknown",
        restoreRequired: false,
      };
      let power: HeatingPowerCommand | undefined = powerCommands[zone.key];
      if (power && power.climate !== zone.climate) {
        delete powerCommands[zone.key];
        power = undefined;
      }
      if (!power && effectiveMode && effectiveMode !== "off" && this.isRecord(previous) &&
          this.isRecord(previous.zones)) {
        const previousZone = previous.zones[zone.key];
        if (this.isRecord(previousZone) && previousZone.climate === zone.climate &&
            ((previousZone.mode ?? previous.mode) === "off" || previousZone.restoreRequired === true)) {
          power = { climate: zone.climate, action: "off", confirmed: climateState === "off", restoreRequired: true };
        }
      }
      if (startupCheck && effectiveMode && (!climateAvailable ||
          (effectiveMode !== "off" && !power?.restoreRequired && current === null))) {
        if (effectiveMode === "off") {
          powerCommands[zone.key] = power ?? {
            climate: zone.climate, action: "off", confirmed: false, restoreRequired: true,
          };
          heating.zones[zone.key].restoreRequired = true;
        } else if (power?.restoreRequired) {
          powerCommands[zone.key] = power;
          heating.zones[zone.key].restoreRequired = true;
        }
        summary.zones[zone.key] = {
          climate: zone.climate, targetTemperature: target ?? null, currentSetpoint: current,
          reason: "climate_unavailable",
        };
        return;
      }
      if (effectiveMode === "off") {
        delete lastCommands[zone.key];
        const cancelPendingOn = power?.action === "on" && !power.confirmed &&
          power.sentAt !== undefined;
        if (!power || power.action !== "off") {
          power = { climate: zone.climate, action: "off", confirmed: false, restoreRequired: true, forceSend: cancelPendingOn };
        }
        if (climateAvailable && climateState !== "off" &&
            (startupCheck || (this.config.zoneModes?.[zone.key] === "off" && power.confirmed))) {
          power = { ...power, confirmed: false, sentAt: startupCheck ? undefined : power.sentAt };
        }
        if (climateState === "off" && !power.forceSend) power = { ...power, confirmed: true };
        let deferred = false;
        if (!power.confirmed && (power.sentAt === undefined || now - power.sentAt >= COMMAND_RETRY_MS)) {
          if (send(zone, { topic: "command", payload: {
            action: "climate.turn_off", data: { entity_id: zone.climate },
          } })) {
            power = { ...power, sentAt: now, forceSend: false };
          } else deferred = true;
        }
        powerCommands[zone.key] = power;
        if (startupCheck && climateAvailable && !deferred) startupPending.delete(zone.key);
        heating.zones[zone.key].restoreRequired = true;
        heating.zones[zone.key].powerStatus = power.confirmed
          ? (climateState === "off" ? "off" : heating.zones[zone.key].powerStatus)
          : "turning_off";
        summary.zones[zone.key] = {
          climate: zone.climate, targetTemperature: null, currentSetpoint: current,
          reason: deferred ? "deferred" : power.confirmed ? "off" : "turning_off",
        };
        return;
      }
      if (effectiveMode === "cozy" && this.config.zoneModes?.[zone.key] === "cozy" &&
          target !== undefined && climateState === "off" && !power?.restoreRequired) {
        power = { climate: zone.climate, action: "on", confirmed: false, restoreRequired: true };
      }
      if (effectiveMode && power?.restoreRequired) {
        heating.zones[zone.key].restoreRequired = true;
        if (power.action === "off") {
          power = { climate: zone.climate, action: "on", confirmed: false, restoreRequired: true };
        }
        const available = climateAvailable;
        if (startupCheck && available && climateState === "off" && power.confirmed) {
          power = { ...power, confirmed: false };
        }
        if (!power.confirmed) {
          if (power.sentAt !== undefined && available && climateState !== "off") {
            power = { ...power, confirmed: true };
          } else {
            let deferred = false;
            if (power.sentAt === undefined || now - power.sentAt >= COMMAND_RETRY_MS ||
                (startupCheck && available && climateState === "off")) {
              if (send(zone, { topic: "command", payload: {
                action: "climate.turn_on", data: { entity_id: zone.climate },
              } })) {
                power = { ...power, sentAt: now };
              } else deferred = true;
            }
            powerCommands[zone.key] = power;
            if (startupCheck && available && !deferred) startupPending.delete(zone.key);
            heating.zones[zone.key].powerStatus = "turning_on";
            summary.zones[zone.key] = {
              climate: zone.climate, targetTemperature: target ?? null, currentSetpoint: current,
              reason: deferred ? "deferred" : "turning_on",
            };
            return;
          }
        }
        if (!available || climateState === "off") {
          powerCommands[zone.key] = { ...power, confirmed: false };
          heating.zones[zone.key].powerStatus = "turning_on";
          summary.zones[zone.key] = {
            climate: zone.climate, targetTemperature: target ?? null, currentSetpoint: current,
            reason: "climate_unavailable",
          };
          return;
        }
        powerCommands[zone.key] = power;
      }
      let last: LastHeatingCommand | undefined = lastCommands[zone.key];
      if (last && last.climate !== zone.climate) {
        delete lastCommands[zone.key];
        last = undefined;
      }
      if (last && !last.confirmed && current !== null &&
          Math.abs(current - last.temperature) < TEMPERATURE_TOLERANCE) {
        last = { ...last, confirmed: true };
        lastCommands[zone.key] = last;
      }
      let reason: HeatingDecision["reason"];
      const waiting = last && now - last.sentAt < COMMAND_RETRY_MS;
      if (target === undefined) {
        reason = "invalid_target";
      } else if (power?.restoreRequired && power.confirmed) {
        if (send(zone, { topic: "command", payload: {
          action: "climate.set_temperature", data: { entity_id: zone.climate, temperature: target },
        } })) {
          reason = "sent";
          last = { climate: zone.climate, temperature: target, sentAt: now, confirmed: false };
          lastCommands[zone.key] = last;
          powerCommands[zone.key] = { ...power, restoreRequired: false };
          heating.zones[zone.key].restoreRequired = false;
        } else reason = "deferred";
      } else if (waiting && last &&
          !(startupCheck && climateAvailable && current !== null &&
            Math.abs(current - target) >= TEMPERATURE_TOLERANCE) &&
          Math.abs(last.temperature - target) < TEMPERATURE_TOLERANCE) {
        reason = current !== null && Math.abs(current - target) < TEMPERATURE_TOLERANCE
          ? "in_sync"
          : "awaiting_confirmation";
      } else if (current !== null &&
        Math.abs(current - target) < TEMPERATURE_TOLERANCE &&
        !(waiting && last && !last.confirmed &&
          Math.abs(last.temperature - target) >= TEMPERATURE_TOLERANCE)) {
        reason = "in_sync";
      } else {
        if (send(zone, {
          topic: "command",
          payload: {
            action: "climate.set_temperature",
            data: { entity_id: zone.climate, temperature: target },
          },
        })) {
          reason = "sent";
          last = { climate: zone.climate, temperature: target, sentAt: now, confirmed: false };
          lastCommands[zone.key] = last;
        } else reason = "deferred";
      }
      summary.zones[zone.key] = {
        climate: zone.climate,
        targetTemperature: target ?? null,
        currentSetpoint: current,
        reason,
        ...(last ? { lastCommand: last } : {}),
      };
      if (startupCheck && effectiveMode && target !== undefined && climateAvailable &&
          (current !== null || reason === "sent") && reason !== "deferred") startupPending.delete(zone.key);
    });
    this.store.set(CONTEXT_KEY, { lastCommands, powerCommands, deferredZones, startupPendingZones: [...startupPending], summary });
    const previousTemplates = getEntityAttribute(this.config.entities.state, "scheduleTemplates");
    const stateUpdate =
      helperAvailable && (missingSchedule || scheduleChanged || settingsChanged || suggestionsChanged ||
      JSON.stringify(previous) !== JSON.stringify(heating) ||
      JSON.stringify(previousTemplates) !== JSON.stringify(this.config.scheduleTemplates))
        ? this.createStateCommand(entity.state, entity.attributes,
          invalidSchedule ? storedSchedule : schedule,
          invalidSettings ? storedSettings : zoneSettings, suggestions, heating)
        : undefined;
    return { commands, stateUpdate };
  }

  private sensorReading(entity: string | undefined): HeatingState["outdoorTemperature"] {
    const value = entity ? getEntityStateValue(entity) : undefined;
    const unit = entity ? getEntityAttribute(entity, "unit_of_measurement") : undefined;
    return {
      entity: entity ?? null,
      state: typeof value === "string" ? value
        : typeof value === "number" && Number.isFinite(value) ? String(value) : null,
      temperature: numericValue(value),
      unit: typeof unit === "string" && unit.trim() ? unit : null,
    };
  }

  private completeSchedule(existing: ScheduleAttribute): {
    schedule: ScheduleAttribute;
    changed: boolean;
  } {
    const schedule: ScheduleAttribute = { ...existing };
    let changed = false;
    this.config.zones.forEach((zone) => {
      const current = existing[zone.key];
      if (current === undefined) {
        schedule[zone.key] = {};
        changed = true;
      } else if (current === null || typeof current !== "object" || Array.isArray(current)) {
        this.log(`Nieprawidłowy harmonogram strefy ${zone.key}; nie zastępuję istniejących danych`);
        return;
      } else {
        schedule[zone.key] = { ...current };
      }
      DAYS.forEach((day) => {
        if (schedule[zone.key][day] === undefined) {
          const defaultDay: ScheduleDay = Array(96).fill(DEFAULT_TEMPERATURE);
          schedule[zone.key][day] = defaultDay;
          changed = true;
        }
      });
    });
    return { schedule, changed };
  }

  private isScheduleAttribute(value: unknown): value is ScheduleAttribute {
    return this.isRecord(value);
  }

  private isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  private completeSuggestionSettings(existing: unknown): {
    suggestions: unknown;
    changed: boolean;
  } {
    if (existing !== undefined && !this.isRecord(existing)) {
      this.log("Nieprawidłowy atrybut suggestionSettings; nie zastępuję istniejących danych");
      return { suggestions: existing, changed: false };
    }
    const suggestions: Record<string, unknown> = { ...existing };
    const defaults = {
      suggestOn: { enabled: false, outdoorTemperatureThreshold: 12 },
      suggestOff: { enabled: false, outdoorTemperatureThreshold: 25 },
    };
    let changed = existing === undefined;
    for (const [key, values] of Object.entries(defaults)) {
      const current = suggestions[key];
      if (current !== undefined && !this.isRecord(current)) {
        this.log(`Nieprawidłowe ustawienie suggestionSettings.${key}; nie zastępuję istniejących danych`);
        continue;
      }
      const option: Record<string, unknown> = { ...current };
      for (const [field, value] of Object.entries(values)) {
        if (option[field] === undefined) {
          option[field] = value;
          changed = true;
        }
      }
      if (typeof option.enabled !== "boolean" ||
          typeof option.outdoorTemperatureThreshold !== "number" ||
          !Number.isFinite(option.outdoorTemperatureThreshold)) {
        this.log(`Nieprawidłowe pola suggestionSettings.${key}; nie zastępuję istniejących danych`);
      }
      suggestions[key] = option;
    }
    return { suggestions, changed };
  }

  private completeSettings(existing: Record<string, unknown>): {
    zoneSettings: Record<string, unknown>;
    changed: boolean;
  } {
    const zoneSettings = { ...existing };
    let changed = false;
    this.config.zones.forEach((zone) => {
      const current = existing[zone.key];
      if (current !== undefined && !this.isRecord(current)) {
        this.log(`Nieprawidłowe ustawienia strefy ${zone.key}; nie zastępuję istniejących danych`);
        return;
      }
      const settings: Record<string, unknown> = { ...current };
      const defaults = { ...zone.settings, scheduleGrouping: "individual" };
      Object.entries(defaults).forEach(([key, value]) => {
        if (settings[key] === undefined) {
          settings[key] = value;
          changed = true;
        }
      });
      if (!GROUPINGS.some((grouping) => grouping === settings.scheduleGrouping)) {
        this.log(`Nieprawidłowe ustawienie scheduleGrouping dla strefy ${zone.key}`);
      }
      zoneSettings[zone.key] = settings;
    });
    return { zoneSettings, changed };
  }

  private createStateCommand(
    state: string,
    attributes: Record<string, unknown> | undefined,
    schedule: ScheduleAttribute,
    zoneSettings: Record<string, unknown>,
    suggestionSettings: unknown,
    heating: HeatingState,
  ): ScheduleStateCommand {
    return {
      topic: "state",
      payload: {
        path: `/api/states/${this.config.entities.state}`,
        data: {
          state,
          attributes: {
            ...attributes,
            schedule,
            zoneSettings,
            suggestionSettings,
            heating,
            scheduleTemplates: this.config.scheduleTemplates,
            updated_by: "HeatingSchedule",
          },
        },
      },
    };
  }

  private mode(): HeatingMode | undefined {
    const value = getEntityStateValue(this.config.entities.mode);
    if (value === "off" || value === "schedule" || value === "vacation" || value === "cozy") {
      return value;
    }
    this.log(`Nieznany tryb ogrzewania: ${String(value)}`);
    return undefined;
  }

  private targetTemperature(
    zone: HeatingZone,
    settings: Record<string, unknown>,
    mode: Exclude<HeatingMode, "off">,
    schedule: ScheduleAttribute,
    day: string,
    slot: number,
  ): number | undefined {
    if (mode === "vacation") {
      return this.configuredValue(
        settings.vacationTemperature,
        "vacationTemperature",
        zone.name,
      );
    }

    const slots = schedule[zone.key]?.[day];
    if (!Array.isArray(slots) || slots.length !== 96) {
      this.log(
        `Nieprawidłowy harmonogram ${zone.key}.${day}: oczekiwano 96 wartości`,
      );
      return undefined;
    }
    const scheduled = slots[slot];
    if (typeof scheduled !== "number" || !Number.isFinite(scheduled)) {
      this.log(`Nieprawidłowa temperatura ${zone.key}.${day}[${slot}]`);
      return undefined;
    }
    if (mode === "schedule") return scheduled;

    const minimum = this.configuredValue(
      settings.cozyMinimumTemperature,
      "cozyMinimumTemperature",
      zone.name,
    );
    const boost = this.configuredValue(
      settings.cozyBoost,
      "cozyBoost",
      zone.name,
    );
    if (minimum === undefined || boost === undefined) return undefined;
    return Math.max(minimum, scheduled + boost);
  }

  private configuredValue(
    value: unknown,
    setting: string,
    zoneName: string,
  ): number | undefined {
    if (typeof value !== "number" || !Number.isFinite(value)) {
      this.log(`Nieprawidłowe ustawienie ${setting} dla strefy ${zoneName}`);
      return undefined;
    }
    return value;
  }

  private log(message: string) {
    if (console.warn) {
      console.warn(`[HeatingSchedule] ${message}`);
    }
  }
}
