/** The ways "Remind me later" can be set: in a day, a week or a month from now, or at a time you pick. */
export type RemindChoice = "day" | "week" | "month" | "custom";

/** The choices as the popup lists them, in this order. */
export const REMIND_CHOICES: { id: RemindChoice; label: string }[] = [
  { id: "day", label: "In a day" },
  { id: "week", label: "In a week" },
  { id: "month", label: "In a month" },
  { id: "custom", label: "At a time I pick" },
];

/** How many years ahead a reminder can be set, so a typo in the year can't hide an item for good. */
export const MAX_REMIND_YEARS = 5;

/** The same, in milliseconds. */
export const MAX_REMIND_AHEAD_MS = MAX_REMIND_YEARS * 366 * 24 * 60 * 60 * 1000;

/** How often the app looks for due reminders. A reminder shows within this long of its time. */
export const REMINDER_CHECK_MS = 30_000;

/**
 * When a reminder set now goes off. A day, a week and a month keep the same clock time (so "in a day" at 9:30 is
 * 9:30 tomorrow, even across a clock change), and a month from the 31st is the last day of the next month.
 * @param choice Which choice was picked.
 * @param now The time now.
 * @param custom For "At a time I pick", the date and time typed, as a date-time box gives it ("2026-12-08T09:30").
 * @returns The time, or null when a picked time is missing, unreadable, not in the future or too far ahead.
 */
export function remindTime(choice: RemindChoice, now: number, custom = ""): number | null {
  if (choice === "custom") {
    const picked = new Date(custom).getTime();
    return isReminderTime(picked, now) ? picked : null;
  }
  const at = new Date(now);
  if (choice === "day") {
    at.setDate(at.getDate() + 1);
  } else if (choice === "week") {
    at.setDate(at.getDate() + 7);
  } else {
    const day = at.getDate();
    at.setDate(1);
    at.setMonth(at.getMonth() + 1);
    const lastDay = new Date(at.getFullYear(), at.getMonth() + 1, 0).getDate();
    at.setDate(Math.min(day, lastDay));
  }
  return at.getTime();
}

/**
 * Whether a time can be a reminder: a real time, later than now, and not more than MAX_REMIND_AHEAD_MS away.
 * @param at The time.
 * @param now The time now.
 * @returns Whether it can.
 */
export function isReminderTime(at: number, now: number): boolean {
  return Number.isFinite(at) && at > now && at - now <= MAX_REMIND_AHEAD_MS;
}

/**
 * A reminder's time as the list shows it, e.g. "Tue, Dec 8, 9:30 AM".
 * @param at The time.
 * @returns The words.
 */
export function describeReminder(at: number): string {
  const date = new Date(at);
  // The year only when it isn't this one, so next December doesn't read as this December.
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", year, hour: "numeric", minute: "2-digit" });
}

/** The longest item text a reminder shows. */
const MAX_REMINDER_TEXT_CHARS = 120;

/**
 * An item's text as a reminder shows it (in the notification and the Reminders list): the first line, without
 * Markdown marks, cut short.
 * @param markdown The item.
 * @returns The words.
 */
export function reminderText(markdown: string): string {
  const firstLine =
    markdown
      .split("\n")
      .map((line) => line.trim())
      .find((line) => line !== "") ?? "";
  const plain = firstLine
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, "")
    .replace(/[*_`~#>]/g, "")
    .trim();
  return plain.length > MAX_REMINDER_TEXT_CHARS ? `${plain.slice(0, MAX_REMINDER_TEXT_CHARS - 1)}…` : plain || "A TODO";
}

/**
 * A time as a date-time box wants it ("2026-12-08T09:30"), in local time, for the box's starting value.
 * @param at The time.
 * @returns The text.
 */
export function toDateTimeInput(at: number): string {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
