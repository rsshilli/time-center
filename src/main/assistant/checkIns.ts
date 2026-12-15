import type { CheckInKind, RyanBot } from "./RyanBot";

/** How often the clock is looked at. */
export const CHECK_IN_TICK_MS = 60_000;

/** The hour of the morning brief, and the last hour a brief that was missed (the Mac asleep) still runs. */
export const BRIEF_HOUR = 8;
export const LATEST_BRIEF_HOUR = 12;

/** The first and last hour of the day with a check-in, on the hour. */
export const FIRST_CHECK_IN_HOUR = 9;
export const LAST_CHECK_IN_HOUR = 17;

/** Where the day of the last brief and the hour of the last check-in are kept, so a restart doesn't repeat them. */
export const LAST_BRIEF_SETTING = "assistant.checkIns.lastBrief";
export const LAST_CHECK_IN_SETTING = "assistant.checkIns.lastHourly";

/** What the check-ins need, injected for tests. */
export interface CheckInDeps {
  bot: Pick<RyanBot, "checkIn">;
  settings: { getSetting(key: string): string | null; setSetting(key: string, value: string): void };
  /** Pops up a check-in's important line; clicking it opens the main chat. */
  notify(line: string, conversationId: number): void;
  log(message: string): void;
  now(): number;
}

/**
 * Runs RyanBot's check-ins in the main chat on weekdays: the morning brief at 8:00, then one on each hour from 9:00 to
 * 17:00. A brief missed while the Mac was asleep runs on waking until noon; a missed hourly one is skipped (the next
 * one covers it). When RyanBot is busy answering in the main chat, the check-in waits for the next minute.
 */
export class CheckIns {
  private timer: ReturnType<typeof setInterval> | null = null;
  /** Set while a check-in runs, so a slow one never overlaps the next. */
  private running = false;

  /** @param deps RyanBot, where the last runs are kept, and the notifier. */
  constructor(private readonly deps: CheckInDeps) {}

  /** Looks now, then every minute. */
  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), CHECK_IN_TICK_MS);
  }

  /** Stops looking. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Runs the check-in that's due, if any.
   * @returns When it's done.
   */
  async tick(): Promise<void> {
    if (this.running) {
      return;
    }
    const due = dueCheckIn(this.deps.now(), this.deps.settings.getSetting(LAST_BRIEF_SETTING), this.deps.settings.getSetting(LAST_CHECK_IN_SETTING));
    if (due === null) {
      return;
    }
    await this.run(due.kind, due.day, due.hourKey);
  }

  /**
   * Runs a check-in now, whatever the time (the main chat's "Check in now" button). It doesn't change when the next
   * scheduled one runs.
   * @returns When it's done.
   */
  async runNow(): Promise<void> {
    if (this.running) {
      throw new Error("A check-in is already running.");
    }
    await this.run("now", null, null);
  }

  /**
   * Runs one check-in, marking it done first so it can't start twice; a check-in that couldn't start (RyanBot busy in
   * the main chat) is unmarked, to try again next minute.
   * @param kind The brief, an hourly one, or "now" for the button (whose failure is thrown, to show beside it).
   * @param day The day to note as briefed, or null.
   * @param hourKey The hour to note as checked, or null.
   */
  private async run(kind: CheckInKind, day: string | null, hourKey: string | null): Promise<void> {
    const { settings } = this.deps;
    const before = { brief: settings.getSetting(LAST_BRIEF_SETTING), hourly: settings.getSetting(LAST_CHECK_IN_SETTING) };
    if (day !== null) {
      settings.setSetting(LAST_BRIEF_SETTING, day);
    }
    // A brief that was missed until after noon is skipped for the day: noted at the first hourly one.
    if (kind === "hourly" && hourKey !== null) {
      settings.setSetting(LAST_BRIEF_SETTING, hourKey.slice(0, 10));
    }
    if (hourKey !== null) {
      settings.setSetting(LAST_CHECK_IN_SETTING, hourKey);
    }
    this.running = true;
    try {
      const result = await this.deps.bot.checkIn(kind);
      if (result.error !== null) {
        this.deps.log(`${kind} check-in failed: ${result.error}`);
        // You pressed the button, so you see why nothing came.
        if (kind === "now") {
          throw new Error(result.error);
        }
      } else if (result.notify !== null) {
        this.deps.notify(result.notify, result.conversationId);
      }
    } catch (error) {
      settings.setSetting(LAST_BRIEF_SETTING, before.brief ?? "");
      settings.setSetting(LAST_CHECK_IN_SETTING, before.hourly ?? "");
      this.deps.log(`${kind} check-in waits: ${error instanceof Error ? error.message : String(error)}`);
      if (day === null && hourKey === null) {
        throw error;
      }
    } finally {
      this.running = false;
    }
  }
}

/**
 * Which check-in is due at a moment, given the last ones run.
 * @param now The current time.
 * @param lastBrief The day (YYYY-MM-DD) of the last brief, or null.
 * @param lastHourly The hour (YYYY-MM-DDTHH) of the last check-in, or null.
 * @returns The check-in, with the day to note as briefed (null for an hourly one) and the hour to note once it
 *   starts, or null when none is due.
 */
export function dueCheckIn(now: number, lastBrief: string | null, lastHourly: string | null): { kind: CheckInKind; day: string | null; hourKey: string } | null {
  const date = new Date(now);
  const weekday = date.getDay();
  if (weekday === 0 || weekday === 6) {
    return null;
  }
  const hour = date.getHours();
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const hourKey = `${day}T${String(hour).padStart(2, "0")}`;
  if (hour < BRIEF_HOUR) {
    return null;
  }
  // The brief stands in for that hour's check-in, so the two never run back to back.
  if (lastBrief !== day && hour < LATEST_BRIEF_HOUR) {
    return { kind: "brief", day, hourKey };
  }
  if (hour >= FIRST_CHECK_IN_HOUR && hour <= LAST_CHECK_IN_HOUR && lastHourly !== hourKey) {
    return { kind: "hourly", day: null, hourKey };
  }
  return null;
}
