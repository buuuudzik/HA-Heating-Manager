let states: Record<string, any> = Object.create(null);

export function useEntityStates(next: Record<string, any>) {
  states = next;
}

export function getEntityState(entityId: string) {
  return states[entityId];
}

export function getEntityAttribute(entityId: string, attribute: string) {
  return states[entityId]?.attributes?.[attribute];
}

export function getEntityStateValue(entityId: string) {
  const state = getEntityState(entityId);
  return state?.state;
}

export function getEntityLastChanged(entityId: string) {
  const state = getEntityState(entityId);
  const lastChanged = state?.last_changed; // "2026-10-28T13:59:16.038Z"
  return lastChanged ? +new Date(lastChanged) : undefined;
}

export function getEntityLastUpdated(entityId: string) {
  const state = getEntityState(entityId);
  const lastUpdated = state?.last_updated; // "2026-10-28T13:59:16.038Z"
  return lastUpdated ? +new Date(lastUpdated) : undefined;
}

const ON_VALUES = new Set(["on", "true", "home", "open", "detected"]);

export function isStateOn(value: unknown): boolean {
  if (value === true) return true;
  return typeof value === "string" && ON_VALUES.has(value.toLowerCase());
}

export function getEntityNumberValue(entityId: string): number | undefined {
  const value = Number(getEntityStateValue(entityId));
  return Number.isFinite(value) && getEntityStateValue(entityId) !== "" ? value : undefined;
}
