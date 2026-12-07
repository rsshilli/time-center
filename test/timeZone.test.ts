import { localDayBounds } from "../src/main/activity/dayReport";
import { followSystemTimeZone, syncTimeZone, zoneFromLink, type TimeZoneDeps } from "../src/main/timeZone";

describe("syncTimeZone", () => {
  it("should switch to the Mac's zone when this process is still on the old one", () => {
    const deps = fakeDeps("America/New_York", "America/Chicago");

    expect(syncTimeZone(deps)).toBe(true);
    expect(deps.zone).toBe("America/New_York");
    expect(deps.changes).toEqual([["America/Chicago", "America/New_York"]]);
  });

  it("should leave the zone alone when it already matches", () => {
    const deps = fakeDeps("America/New_York", "America/New_York");

    expect(syncTimeZone(deps)).toBe(false);
    expect(deps.changes).toEqual([]);
  });

  it("should leave the zone alone when the Mac's zone can't be read", () => {
    const deps = fakeDeps(null, "America/Chicago");

    expect(syncTimeZone(deps)).toBe(false);
    expect(deps.zone).toBe("America/Chicago");
  });
});

describe("followSystemTimeZone", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("should check at once, on each notice from macOS, and every interval", () => {
    vi.useFakeTimers();
    const deps = fakeDeps("America/Chicago", "America/Chicago");
    let notify = () => {};
    const stop = followSystemTimeZone(deps, (onChange) => {
      notify = onChange;
    }, 1_000);

    deps.macZone = "America/New_York";
    notify();
    expect(deps.zone).toBe("America/New_York");

    deps.macZone = "America/Denver";
    vi.advanceTimersByTime(1_000);
    expect(deps.zone).toBe("America/Denver");

    stop();
    deps.macZone = "America/Chicago";
    vi.advanceTimersByTime(5_000);
    expect(deps.zone).toBe("America/Denver");
  });

  it("should make the main process's midnight follow a real zone change", () => {
    const original = process.env.TZ;
    try {
      process.env.TZ = "America/Chicago";
      const at = Date.UTC(2026, 11, 7, 14, 22);
      const chicago = localDayBounds(at).dayStart;
      const stop = followSystemTimeZone({
        readZone: () => "America/New_York",
        currentZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
        setZone: (zone) => {
          process.env.TZ = zone;
        },
      });
      stop();

      expect(chicago - localDayBounds(at).dayStart).toBe(60 * 60 * 1000);
      expect(new Date(localDayBounds(at).dayStart).toISOString()).toBe("2026-12-07T05:00:00.000Z");
    } finally {
      process.env.TZ = original;
    }
  });
});

describe("zoneFromLink", () => {
  it("should return the zone name from the /etc/localtime link", () => {
    expect(zoneFromLink("/var/db/timezone/zoneinfo/America/New_York")).toBe("America/New_York");
  });

  it("should return null for a missing or odd link", () => {
    expect(zoneFromLink(null)).toBeNull();
    expect(zoneFromLink("/etc/somewhere")).toBeNull();
  });
});

/**
 * A fake Mac and process clock.
 * @param macZone The Mac's zone.
 * @param zone The process's zone.
 * @returns Deps that record changes.
 */
function fakeDeps(macZone: string | null, zone: string): TimeZoneDeps & { macZone: string | null; zone: string; changes: string[][] } {
  const deps = {
    macZone,
    zone,
    changes: [] as string[][],
    readZone: () => deps.macZone,
    currentZone: () => deps.zone,
    setZone: (next: string) => {
      deps.zone = next;
    },
    onChange: (from: string, to: string) => {
      deps.changes.push([from, to]);
    },
  };
  return deps;
}
