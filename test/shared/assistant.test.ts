import { describe, expect, it } from "vitest";
import {
  ASSISTANT_MODELS,
  assertAssistantModel,
  assertSchedule,
  DEFAULT_ASSISTANT_MODEL,
  describeSchedule,
  nextRunTime,
  titleFrom,
  type TaskSchedule,
} from "../../src/shared/assistant";

/** A Monday, 2026-11-30, 10:00 local. */
const MONDAY_10 = new Date(2026, 10, 30, 10).getTime();

/** Builds a schedule. */
const schedule = (kind: TaskSchedule["kind"], time: string, extra: Partial<TaskSchedule> = {}): TaskSchedule => ({
  kind,
  time,
  weekday: null,
  date: null,
  ...extra,
});

describe("nextRunTime", () => {
  it("should run a daily task later today when its time hasn't passed", () => {
    expect(nextRunTime(schedule("daily", "17:00"), MONDAY_10)).toBe(new Date(2026, 10, 30, 17).getTime());
  });

  it("should run a daily task tomorrow when its time has passed", () => {
    expect(nextRunTime(schedule("daily", "09:00"), MONDAY_10)).toBe(new Date(2026, 11, 1, 9).getTime());
  });

  it("should never run at the very moment given, so a run doesn't repeat itself", () => {
    const at = new Date(2026, 10, 30, 17).getTime();
    expect(nextRunTime(schedule("daily", "17:00"), at)).toBe(new Date(2026, 11, 1, 17).getTime());
  });

  it("should skip Saturday and Sunday for a weekdays task", () => {
    const friday6pm = new Date(2026, 11, 4, 18).getTime();
    expect(nextRunTime(schedule("weekdays", "17:00"), friday6pm)).toBe(new Date(2026, 11, 7, 17).getTime());
  });

  it("should run a weekly task on its weekday", () => {
    expect(nextRunTime(schedule("weekly", "08:30", { weekday: 5 }), MONDAY_10)).toBe(new Date(2026, 11, 4, 8, 30).getTime());
    expect(nextRunTime(schedule("weekly", "08:30", { weekday: 1 }), MONDAY_10)).toBe(new Date(2026, 11, 7, 8, 30).getTime());
  });

  it("should run a one-off once, and not at all once its time has passed", () => {
    const once = schedule("once", "09:30", { date: "2026-12-08" });
    expect(nextRunTime(once, MONDAY_10)).toBe(new Date(2026, 11, 8, 9, 30).getTime());
    expect(nextRunTime(once, new Date(2026, 11, 8, 9, 30).getTime())).toBeNull();
  });
});

describe("assertSchedule", () => {
  it("should accept each kind with the fields it needs and drop the ones it doesn't", () => {
    expect(assertSchedule({ kind: "daily", time: "17:00", weekday: 3, date: "2026-01-01" })).toEqual(schedule("daily", "17:00"));
    expect(assertSchedule({ kind: "weekly", time: "08:00", weekday: 0 })).toEqual(schedule("weekly", "08:00", { weekday: 0 }));
    expect(assertSchedule({ kind: "once", time: "23:59", date: "2026-02-28" })).toEqual(schedule("once", "23:59", { date: "2026-02-28" }));
  });

  it("should refuse a schedule that would never run or names a time that doesn't exist", () => {
    expect(() => assertSchedule({ kind: "hourly", time: "17:00" })).toThrow(/once/);
    expect(() => assertSchedule({ kind: "daily", time: "24:00" })).toThrow(/HH:MM/);
    expect(() => assertSchedule({ kind: "daily", time: "5pm" })).toThrow(/HH:MM/);
    expect(() => assertSchedule({ kind: "weekly", time: "08:00", weekday: 7 })).toThrow(/weekday/);
    expect(() => assertSchedule({ kind: "once", time: "08:00", date: "2026-02-30" })).toThrow(/YYYY-MM-DD/);
    expect(() => assertSchedule(null)).toThrow(/schedule/);
  });
});

describe("describeSchedule", () => {
  it("should say each kind of schedule in words", () => {
    expect(describeSchedule(schedule("daily", "17:00"))).toMatch(/^Every day at 5:00\sPM$/);
    expect(describeSchedule(schedule("weekdays", "09:05"))).toMatch(/^Weekdays at 9:05\sAM$/);
    expect(describeSchedule(schedule("weekly", "08:00", { weekday: 5 }))).toMatch(/^Fridays at 8:00\sAM$/);
    expect(describeSchedule(schedule("once", "09:30", { date: "2026-12-08" }))).toMatch(/^Once, Tue, Dec 8 at 9:30\sAM$/);
  });
});

describe("titleFrom", () => {
  it("should take the first line and cut a long one to fit the list", () => {
    expect(titleFrom("  What did I do yesterday?\nmore")).toBe("What did I do yesterday?");
    expect(titleFrom("x".repeat(80))).toHaveLength(80);
    expect(titleFrom("x".repeat(200))).toHaveLength(140);
    expect(titleFrom("x".repeat(200)).endsWith("…")).toBe(true);
    expect(titleFrom("   ")).toBe("New chat");
  });
});

describe("ASSISTANT_MODELS", () => {
  it("should list the models strongest first, with Opus still the default", () => {
    expect(ASSISTANT_MODELS).toEqual(["fable", "opus", "sonnet", "haiku"]);
    expect(DEFAULT_ASSISTANT_MODEL).toBe("opus");
  });
});

describe("assertAssistantModel", () => {
  it("should accept the four models and refuse anything else", () => {
    expect(assertAssistantModel("fable")).toBe("fable");
    expect(() => assertAssistantModel("gpt")).toThrow("That isn't a model RyanBot can use.");
    expect(() => assertAssistantModel(null)).toThrow();
  });
});
