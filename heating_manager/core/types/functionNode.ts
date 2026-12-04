export type EntityEvent = {};

export const SCHEDULE_EVENT = "schedule_event";
export const STATE_CHANGED_EVENT = "state_changed_event";
export const SCRIPT_COMMAND_EVENT = "node-red-scripts_command";

export type ScriptCommandEvent = {
  topic: typeof SCRIPT_COMMAND_EVENT;
  payload: {
    script_name?: string;
    payload: unknown;
  };
};

export type RawScriptCommandEvent = {
  topic?: string;
  payload: {
    event_type: typeof SCRIPT_COMMAND_EVENT;
    data?: unknown;
    event?: unknown;
  };
};

export type ScheduleEvent = {
  topic: typeof SCHEDULE_EVENT;
  payload: {
    year: number;
    month: number;
    day: number;
    hour: number;
    minutes: number;
    seconds: number;
    weekday: number;
  };
};

type EntityState = {
  state: any;
  last_changed?: string;
  attributes?: Record<string, unknown>;
};

export type StateChangedEvent = {
  topic: typeof STATE_CHANGED_EVENT;
  payload: {
    event_type: string;
    entity_id: string;
    event: {
      old_state: EntityState;
      new_state: EntityState;
    };
  };
  original_msg: any;
};

export type ScriptEvent = ScheduleEvent | StateChangedEvent | ScriptCommandEvent;

export type FunctionNode = (event: ScriptEvent | RawScriptCommandEvent) => any;
