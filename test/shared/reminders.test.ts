import { REMIND_CHOICES, describeReminder, isReminderTime, reminderText, remindTime, toDateTimeInput } from "../../src/shared/reminders";

describe("REMIND_CHOICES", () => {
  it("should offer a day, a week, a month and a time you pick, in that order", () => {
    expect(REMIND_CHOICES.map((choice) => choice.label)).toEqual(["In a day", "In a week", "In a month", "At a time I pick"]);
  });
});

describe("remindTime", () => {
  const now = new Date(2026, 11, 1, 9, 30).getTime();

  it("should keep the clock time for a day, a week and a month", () => {
    expect(remindTime("day", now)).toBe(new Date(2026, 11, 2, 9, 30).getTime());
    expect(remindTime("week", now)).toBe(new Date(2026, 11, 8, 9, 30).getTime());
    expect(remindTime("month", now)).toBe(new Date(2027, 0, 1, 9, 30).getTime());
  });

  it("should land on the last day of a shorter month", () => {
    expect(remindTime("month", new Date(2027, 0, 31, 9).getTime())).toBe(new Date(2027, 1, 28, 9).getTime());
  });

  it("should take a picked time only when it's readable and in the future", () => {
    expect(remindTime("custom", now, "2026-12-08T14:00")).toBe(new Date(2026, 11, 8, 14).getTime());
    expect(remindTime("custom", now, "2026-11-30T14:00")).toBeNull();
    expect(remindTime("custom", now, "")).toBeNull();
    expect(remindTime("custom", now, "nonsense")).toBeNull();
  });
});

describe("isReminderTime", () => {
  it("should need a real time later than now and within five years", () => {
    const now = Date.UTC(2026, 11, 1);
    expect(isReminderTime(now + 1, now)).toBe(true);
    expect(isReminderTime(now, now)).toBe(false);
    expect(isReminderTime(now + 6 * 366 * 86_400_000, now)).toBe(false);
    expect(isReminderTime(Number.NaN, now)).toBe(false);
  });
});

describe("describeReminder", () => {
  it("should name the weekday, date and time, and the year only when it isn't this one", () => {
    const year = new Date().getFullYear();
    const thisYear = new Date(year, 11, 8, 9, 30);
    const weekday = thisYear.toLocaleString("en-US", { weekday: "short" });
    expect(describeReminder(thisYear.getTime())).toBe(`${weekday}, Dec 8, 9:30 AM`);
    expect(describeReminder(new Date(year + 1, 11, 8, 9, 30).getTime())).toMatch(new RegExp(`Dec 8, ${year + 1}`));
  });
});

describe("reminderText", () => {
  it("should show the first line without Markdown marks", () => {
    expect(reminderText("\n**Ask** [Julia](https://x) about `export`\n- [ ] step")).toBe("Ask Julia about export");
    expect(reminderText("- [ ] Book the room")).toBe("Book the room");
    expect(reminderText("")).toBe("A TODO");
  });

  it("should cut a long item short", () => {
    const text = reminderText("a".repeat(500));
    expect(text).toHaveLength(120);
    expect(text.endsWith("…")).toBe(true);
  });
});

describe("toDateTimeInput", () => {
  it("should give the local date and time a date-time box reads back as the same moment", () => {
    const at = new Date(2026, 11, 8, 9, 5).getTime();
    expect(toDateTimeInput(at)).toBe("2026-12-08T09:05");
    expect(new Date(toDateTimeInput(at)).getTime()).toBe(at);
  });
});
