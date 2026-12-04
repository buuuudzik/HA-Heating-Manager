export const log = (...args: any[]) => {
  console.warn(args);
};

export type Logger = (...args: any[]) => void;

const noop: Logger = () => {};

export const createLogger = (enabled: unknown, prefix?: string): Logger =>
  enabled
    ? (...args: any[]) => log(...(prefix ? [`[${prefix}]`, ...args] : args))
    : noop;

/** Logi centralne są aktywne, gdy logging=true globalnie lub w którejkolwiek strefie. */
export const isAnyLoggingEnabled = (config: {
  settings?: { logging?: unknown };
  zones?: { settings?: { logging?: unknown } }[];
}): boolean =>
  !!config.settings?.logging ||
  (config.zones ?? []).some((zone) => !!zone.settings?.logging);
