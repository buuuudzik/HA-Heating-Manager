export type HeatingCalibrationZone = {
  name: string;
  entityId: string;
  remoteTempEntityId: string;
  calibrationEntityId: string;
};

export type HeatingCalibrationConfig = {
  version: string;
  settings: {
    intervalMinutes: number;
    retryIntervalSeconds: number;
    maxAttempts: number;
    minOffset: number;
    maxOffset: number;
    logging: boolean;
  };
  zones: HeatingCalibrationZone[];
};

export type TemperatureStalePeriod = "4h" | "1d" | "1w" | "1mo";

export type CalibrationStore = {
  get: (key: string) => unknown;
  set: (key: string, value: HeatingCalibrationState) => void;
};

export type HeatingCalibrationState = HeatingCalibrationZone & {
  evaluatedAt: number;
  status: "invalid_data" | "cooldown" | "out_of_range" | "unchanged" | "command_sent" | "confirmed" | "error";
  controlStatus?: "pending" | "error" | "ok";
  controlError?: string;
  reason?: string;
  correctedTemp?: number;
  rawTemp?: number;
  realTemp?: number;
  offsetTemp?: number;
  desiredOffset?: number;
  offsetChangedAt?: number;
  lastSentAt?: number;
  lastSentOffset?: number;
  pendingAttempts?: number;
  nextAllowedAt?: number;
  temperatureStatus?: "unavailable" | "changing" | "stale";
  temperatureLastValue?: number;
  temperatureLastChangedAt?: number;
  temperatureStalePeriods?: TemperatureStalePeriod[];
};

export type CalibrationCommand = {
  topic: "command";
  payload: {
    action: "number.set_value";
    data: { entity_id: string; value: number };
  };
};
