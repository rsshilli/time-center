import { describe, expect, it, vi } from "vitest";
import { CheckIns, LAST_BRIEF_SETTING, LAST_CHECK_IN_SETTING, dueCheckIn } from "../../src/main/assistant/checkIns";
import { reminderNote, taskAnswerNote } from "../../src/main/assistant/mainChatNotes";

/** Monday 2026-12-14 at a given hour and minute, local time. */
const monday = (hour: number, minute = 0) => new Date(2026, 11, 14, hour, minute).getTime();

describe("dueCheckIn", () => {
  it("should run the brief at 8:00, then one check-in each hour from 9:00 to 17:00", () => {
    expect(dueCheckIn(monday(7, 59), null, null)).toBeNull();
    expect(dueCheckIn(monday(8), null, null)).toEqual({ kind: "brief", day: "2026-12-14", hourKey: "2026-12-14T08" });
    expect(dueCheckIn(monday(8, 30), "2026-12-14", "2026-12-14T08")).toBeNull();
    expect(dueCheckIn(monday(9), "2026-12-14", "2026-12-14T08")).toEqual({ kind: "hourly", day: null, hourKey: "2026-12-14T09" });
    expect(dueCheckIn(monday(9, 40), "2026-12-14", "2026-12-14T09")).toBeNull();
    expect(dueCheckIn(monday(17, 10), "2026-12-14", "2026-12-14T16")).toMatchObject({ kind: "hourly" });
    expect(dueCheckIn(monday(18), "2026-12-14", "2026-12-14T17")).toBeNull();
  });

  it("should run a brief missed while asleep on waking before noon, and skip it after", () => {
    expect(dueCheckIn(monday(10, 15), "2026-12-11", "2026-12-11T17")).toMatchObject({ kind: "brief", hourKey: "2026-12-14T10" });
    expect(dueCheckIn(monday(13), "2026-12-11", "2026-12-11T17")).toMatchObject({ kind: "hourly", hourKey: "2026-12-14T13" });
  });

  it("should do nothing at weekends", () => {
    expect(dueCheckIn(new Date(2026, 11, 12, 10).getTime(), null, null)).toBeNull();
    expect(dueCheckIn(new Date(2026, 11, 13, 10).getTime(), null, null)).toBeNull();
  });
});

describe("CheckIns", () => {
  /** Settings kept in a map. */
  const settingsMap = (initial: Record<string, string> = {}) => {
    const values = new Map(Object.entries(initial));
    return { values, getSetting: (key: string) => values.get(key) ?? null, setSetting: (key: string, value: string) => void values.set(key, value) };
  };

  it("should run the due check-in once, note it, and pop up an important line", async () => {
    const settings = settingsMap({ [LAST_BRIEF_SETTING]: "2026-12-14", [LAST_CHECK_IN_SETTING]: "2026-12-14T09" });
    const checkIn = vi.fn(async () => ({ conversationId: 3, posted: true, notify: "Jane needs the deck", error: null }));
    const notify = vi.fn();
    const checkIns = new CheckIns({ bot: { checkIn }, settings, notify, log: () => {}, now: () => monday(10, 1) });

    await checkIns.tick();
    await checkIns.tick();

    expect(checkIn).toHaveBeenCalledTimes(1);
    expect(checkIn).toHaveBeenCalledWith("hourly");
    expect(settings.values.get(LAST_CHECK_IN_SETTING)).toBe("2026-12-14T10");
    expect(notify).toHaveBeenCalledWith("Jane needs the deck", 3);
  });

  it("should try again next minute when RyanBot is busy in the main chat", async () => {
    const settings = settingsMap({ [LAST_BRIEF_SETTING]: "2026-12-13" });
    const checkIn = vi.fn().mockRejectedValueOnce(new Error("busy")).mockResolvedValue({ conversationId: 3, posted: false, notify: null, error: null });
    const checkIns = new CheckIns({ bot: { checkIn }, settings, notify: vi.fn(), log: () => {}, now: () => monday(8, 5) });

    await checkIns.tick();
    expect(settings.values.get(LAST_BRIEF_SETTING)).toBe("2026-12-13");
    await checkIns.tick();

    expect(checkIn).toHaveBeenNthCalledWith(2, "brief");
    expect(settings.values.get(LAST_BRIEF_SETTING)).toBe("2026-12-14");
  });

  it("should show why Check in now failed, without changing when the next check-in runs", async () => {
    const settings = settingsMap({ [LAST_BRIEF_SETTING]: "2026-12-14", [LAST_CHECK_IN_SETTING]: "2026-12-14T09" });
    const checkIn = vi.fn(async () => ({ conversationId: 3, posted: false, notify: null, error: "Claude is signed out." }));
    const checkIns = new CheckIns({ bot: { checkIn }, settings, notify: vi.fn(), log: () => {}, now: () => monday(9, 30) });

    await expect(checkIns.runNow()).rejects.toThrow("Claude is signed out.");

    expect(checkIn).toHaveBeenCalledWith("now");
    expect(settings.values.get(LAST_CHECK_IN_SETTING)).toBe("2026-12-14T09");
  });

  it("should note the day as briefed at the first hourly check-in after a skipped brief", async () => {
    const settings = settingsMap({ [LAST_BRIEF_SETTING]: "2026-12-11" });
    const checkIn = vi.fn(async () => ({ conversationId: 3, posted: false, notify: null, error: null }));
    const checkIns = new CheckIns({ bot: { checkIn }, settings, notify: vi.fn(), log: () => {}, now: () => monday(14, 2) });

    await checkIns.tick();

    expect(checkIn).toHaveBeenCalledWith("hourly");
    expect(settings.values.get(LAST_BRIEF_SETTING)).toBe("2026-12-14");
  });
});

describe("main chat notes", () => {
  it("should name the reminder's section and link the TODO tab", () => {
    expect(reminderNote({ markdown: "**Send** the invoice", section: "personal" })).toMatch(/^⏰ \*\*Reminder\*\* \(Personal TODO\): .*invoice · \[Open TODOs\]\(#\/todos\)$/);
  });

  it("should say a task ran, how many cards wait, quote its answer without next steps, and link its chat", () => {
    const note = taskAnswerNote("End of day", 12, "You spent 6 h on QI-12.\n<next_steps>\n- Log it\n</next_steps>", false, 2);
    expect(note).toBe("🗓️ Scheduled task **End of day** ran. 2 cards wait for your OK. [Open the chat](#/ryanbot/12)\n\n> You spent 6 h on QI-12.");
    expect(taskAnswerNote("End of day", 12, "Signed out", true, 0)).toBe("⚠️ Scheduled task **End of day** couldn't finish: Signed out · [Open the chat](#/ryanbot/12)");
  });
});
