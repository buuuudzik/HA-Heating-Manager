import { STATE_CHANGED_EVENT, SCHEDULE_EVENT, type StateChangedEvent, type ScheduleEvent } from "../types/functionNode";

export const isStateChangedEvent = (event: any): event is StateChangedEvent =>
  event?.topic === STATE_CHANGED_EVENT;

export const isScheduleEvent = (event: any): event is ScheduleEvent =>
  event?.topic === SCHEDULE_EVENT;
