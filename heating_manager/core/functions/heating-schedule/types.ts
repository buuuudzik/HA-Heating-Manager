export type HeatingMode = "off" | "schedule" | "vacation" | "cozy";

export type ScheduleGrouping = "individual" | "weekdays" | "weekend" | "weekdays_weekend" | "week";

export type ValveSensorKind = "position" | "heating_demand";

export type HeatingZone = {
  key: string;
  name: string;
  climate: string;
  temperatureSensor?: string;
  valveSensor?: { entity: string; kind: ValveSensorKind };
  settings: {
    vacationTemperature: number;
    cozyMinimumTemperature: number;
    cozyBoost: number;
  };
};

export type HeatingConfig = {
  version: string;
  entities: {
    mode: string;
    state: string;
    outdoorTemperature?: string;
  };
  zones: HeatingZone[];
  zoneModes?: Record<string, "off" | "cozy">;
  scheduleTemplates: ScheduleTemplate[];
  entitiesIndex: Record<string, boolean>;
};

export type TemplatePeriod = {
  from: string;
  temperature: number;
};

export type TemplateZone = {
  weekdays: TemplatePeriod[];
  weekend: TemplatePeriod[];
};

export type ScheduleTemplate = {
  id: string;
  name: string;
  description: string;
  rooms: Record<string, TemplateZone>;
};

export type ScheduleDay = number[];
export type WeeklySchedule = Record<string, ScheduleDay>;
export type ScheduleAttribute = Record<string, WeeklySchedule>;

export type HeatingCommand = {
  topic: "command";
  payload: {
    action: "climate.set_temperature";
    data: {
      entity_id: string;
      temperature: number;
    };
  } | {
    action: "climate.turn_on" | "climate.turn_off";
    data: { entity_id: string };
  };
};

export type ScheduleStateCommand = {
  topic: "state";
  payload: {
    path: string;
    data: {
      state: string;
      attributes: Record<string, unknown> & {
        schedule: ScheduleAttribute;
        zoneSettings: Record<string, unknown>;
        suggestionSettings: unknown;
        heating: HeatingState;
      };
    };
  };
};

export type HeatingState = {
  mode: string | null;
  outdoorTemperature: {
    entity: string | null;
    state: string | null;
    temperature: number | null;
    unit: string | null;
  };
  zones: Record<string, {
    name: string;
    mode?: HeatingMode | null;
    climate: string;
    temperatureSensor: string | null;
    temperatureSensorState: string | null;
    currentTemperature: number | null;
    temperatureUnit: string | null;
    valve: {
      entity: string | null;
      kind: ValveSensorKind | null;
      state: string | null;
      value: number | null;
      unit: string | null;
    };
    settings: Record<string, unknown> | null;
    targetTemperature: number | null;
    currentSetpoint: number | null;
    climateState: string | null;
    powerStatus: "off" | "turning_off" | "turning_on" | "on" | "unknown";
    restoreRequired: boolean;
  }>;
};

export type HeatingResult = {
  commands: HeatingCommand[];
  stateUpdate?: ScheduleStateCommand;
};

export type LastHeatingCommand = {
  climate: string;
  temperature: number;
  sentAt: number;
  confirmed: boolean;
};

export type HeatingDecision = {
  climate: string;
  targetTemperature: number | null;
  currentSetpoint: number | null;
  reason: "sent" | "awaiting_confirmation" | "in_sync" | "invalid_target" |
    "turning_off" | "off" | "turning_on" | "climate_unavailable" | "deferred";
  lastCommand?: LastHeatingCommand;
};

export type HeatingContext = {
  lastCommands: Record<string, LastHeatingCommand>;
  powerCommands?: Record<string, HeatingPowerCommand>;
  deferredZones?: string[];
  startupPendingZones?: string[];
  summary: {
    evaluatedAt: number;
    mode: string | null;
    error?: string;
    zones: Record<string, HeatingDecision>;
  };

};

export type HeatingPowerCommand = {
  climate: string;
  action: "off" | "on";
  sentAt?: number;
  confirmed: boolean;
  restoreRequired: boolean;
  forceSend?: boolean;
};
