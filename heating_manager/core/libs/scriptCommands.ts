import {
  SCRIPT_COMMAND_EVENT,
  type ScheduleEvent,
  type ScriptCommandEvent,
  type StateChangedEvent,
  type ScriptEvent,
} from "../types/functionNode";
import { isScheduleEvent, isStateChangedEvent } from "./functions";

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export function createScriptCommand(payload: unknown, scriptName?: string): ScriptCommandEvent {
  if (scriptName !== undefined && scriptName.trim() === "") {
    throw new Error("scriptName must not be empty");
  }
  return {
    topic: SCRIPT_COMMAND_EVENT,
    payload: {
      ...(scriptName !== undefined ? { script_name: scriptName } : {}),
      payload,
    },
  };
}

export function dispatchScriptEvent<T>(
  input: unknown,
  scriptName: string,
  handlers: {
    schedule: (event: ScheduleEvent) => T;
    stateChanged: (event: StateChangedEvent) => T;
    command?: (event: ScriptCommandEvent) => T;
    ignored: () => T;
  },
): T {
  const event = routeScriptEvent(input, scriptName);
  if (!event) return handlers.ignored();
  switch (event.topic) {
    case "schedule_event": return handlers.schedule(event);
    case "state_changed_event": return handlers.stateChanged(event);
    case SCRIPT_COMMAND_EVENT:
      if (handlers.command) return handlers.command(event);
      warnUnsupportedCommand(scriptName);
      return handlers.ignored();
  }
}

export function normalizeScriptCommand(input: unknown): ScriptCommandEvent | undefined {
  if (!isRecord(input) || !isRecord(input.payload)) return undefined;
  const envelope = input.payload;
  const data = envelope.event_type === SCRIPT_COMMAND_EVENT ? envelope.data ?? envelope.event
    : input.topic === SCRIPT_COMMAND_EVENT ? envelope
      : undefined;
  if (data === undefined && input.topic !== SCRIPT_COMMAND_EVENT &&
      envelope.event_type !== SCRIPT_COMMAND_EVENT) return undefined;
  if (!isRecord(data) ||
      (data.script_name !== undefined &&
        (typeof data.script_name !== "string" || data.script_name.trim() === ""))) {
    console.warn("[ScriptCommands] Niepoprawne dane komendy lub script_name");
    return undefined;
  }
  return {
    topic: SCRIPT_COMMAND_EVENT,
    payload: {
      ...(typeof data.script_name === "string" ? { script_name: data.script_name } : {}),
      payload: data.payload,
    },
  };
}

export function routeScriptEvent(
  input: unknown,
  scriptName: string,
): ScriptEvent | undefined {
  if (isRecord(input) && (input.topic === SCRIPT_COMMAND_EVENT ||
      (isRecord(input.payload) && input.payload.event_type === SCRIPT_COMMAND_EVENT))) {
    const command = normalizeScriptCommand(input);
    if (command?.payload.script_name !== undefined && command.payload.script_name !== scriptName) {
      return undefined;
    }
    return command;
  }
  if (isScheduleEvent(input) || isStateChangedEvent(input)) return input;
  console.warn(`[${scriptName}] Nieobsługiwany format zdarzenia`);
  return undefined;
}

export function warnUnsupportedCommand(scriptName: string): void {
  console.warn(`[${scriptName}] Nieobsługiwana komenda`);
}
