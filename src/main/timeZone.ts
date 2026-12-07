import { readlinkSync } from "node:fs";

/** How often the Mac's time zone is re-read, in case the change notification never arrives. */
export const TIME_ZONE_CHECK_MS = 60_000;

/** The distributed notification macOS posts when the system time zone changes. */
export const TIME_ZONE_NOTIFICATION = "NSSystemTimeZoneDidChangeDistributedNotification";

/** What following the time zone needs, so tests can pass fakes. */
export interface TimeZoneDeps {
  /** Reads the Mac's current time zone, e.g. "America/New_York", or null if it can't be read. */
  readZone: () => string | null;
  /** The zone this process's dates are using right now. */
  currentZone: () => string;
  /** Switches this process's dates to a zone. */
  setZone: (zone: string) => void;
  /** Hears about a change, e.g. to write it in the app log. */
  onChange?: (from: string, to: string) => void;
}

/**
 * Keeps the main process's dates on the Mac's time zone. Node reads the zone once at start-up, so after
 * travelling the main process keeps the old zone while a reloaded window uses the new one: their "today"
 * starts an hour or more apart, the My time screen throws the day away and shows nothing, and reminders fire
 * at the wrong hour. Checks now, then every minute and whenever `subscribe` reports a change.
 * @param deps How to read and set the zone.
 * @param subscribe Calls back when macOS says the zone changed; optional.
 * @param everyMs How often to check anyway.
 * @returns Stops the checks.
 */
export function followSystemTimeZone(
  deps: TimeZoneDeps = macTimeZoneDeps(),
  subscribe?: (onChange: () => void) => void,
  everyMs: number = TIME_ZONE_CHECK_MS,
): () => void {
  const check = () => {
    syncTimeZone(deps);
  };
  check();
  subscribe?.(check);
  const timer = setInterval(check, everyMs);
  return () => clearInterval(timer);
}

/**
 * Moves this process onto the Mac's zone if it has drifted.
 * @param deps How to read and set the zone.
 * @returns True when the zone was changed.
 */
export function syncTimeZone(deps: TimeZoneDeps): boolean {
  const zone = deps.readZone();
  const current = deps.currentZone();
  if (!zone || zone === current) {
    return false;
  }
  deps.setZone(zone);
  deps.onChange?.(current, zone);
  return true;
}

/**
 * The real Mac: the zone comes from /etc/localtime, and setting TZ makes Node re-read it for every Date
 * and Intl call that follows (checked with node 22: midnight moved an hour on switching Chicago → New York).
 * @param onChange Hears about a change.
 * @returns The deps for followSystemTimeZone.
 */
export function macTimeZoneDeps(onChange?: (from: string, to: string) => void): TimeZoneDeps {
  return {
    readZone: () => zoneFromLink(safeReadLink("/etc/localtime")),
    currentZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    setZone: (zone) => {
      process.env.TZ = zone;
    },
    onChange,
  };
}

/**
 * Pulls the zone name out of the /etc/localtime link target.
 * @param target E.g. "/var/db/timezone/zoneinfo/America/New_York".
 * @returns E.g. "America/New_York", or null.
 */
export function zoneFromLink(target: string | null): string | null {
  const match = target?.match(/zoneinfo\/(.+)$/);
  return match ? match[1] : null;
}

/**
 * Reads a symbolic link without throwing.
 * @param path The link.
 * @returns Where it points, or null.
 */
function safeReadLink(path: string): string | null {
  try {
    return readlinkSync(path);
  } catch {
    return null;
  }
}
