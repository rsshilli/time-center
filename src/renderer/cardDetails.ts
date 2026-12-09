/** One line on an Allow card: a plain label and what it's set to. */
export interface CardField {
  label: string;
  value: CardValue;
}

/** What a field shows: words (links still work), a row of names, or a group of fields inside it. */
export type CardValue = { kind: "text"; text: string } | { kind: "chips"; items: string[] } | { kind: "fields"; fields: CardField[] };

/** Labels for keys whose plain-English name isn't just the key split into words. */
const LABELS: Readonly<Record<string, string>> = {
  summary: "Title",
  attendees: "Guests",
  addGoogleMeetUrl: "Google Meet link",
  conferenceData: "Video call",
  calendarId: "Calendar",
  eventId: "Event",
  sendUpdates: "Tell guests",
  to: "To",
  cc: "Cc",
  bcc: "Bcc",
  url: "Address",
};

/** Keys that hold the start and end of something, shown together as one "When" line. */
const TIME_PAIRS: readonly (readonly [string, string])[] = [
  ["startTime", "endTime"],
  ["start", "end"],
  ["startDate", "endDate"],
  ["timeMin", "timeMax"],
];

/**
 * Lays out a tool's JSON input as labelled fields, so the card reads like a form rather than code.
 * @param text The card's text.
 * @returns The fields, or null when the text isn't a JSON object (a command, a file, a diff), which stays as code.
 */
export function cardFields(text: string): CardField[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) {
    return null;
  }
  const fields = objectFields(parsed);
  return fields.length > 0 ? fields : null;
}

/**
 * The fields of one object, with a start/end pair folded into "When" and empty values left out.
 * @param object The object.
 * @returns Its fields, in the order its keys came.
 */
function objectFields(object: Record<string, unknown>): CardField[] {
  const fields: CardField[] = [];
  const used = new Set<string>();
  for (const [key, value] of Object.entries(object)) {
    if (used.has(key)) {
      continue;
    }
    const pair = TIME_PAIRS.find(([start, end]) => key === start && end in object);
    if (pair) {
      const when = timeRange(object[pair[0]], object[pair[1]]);
      if (when !== null) {
        used.add(pair[1]);
        fields.push({ label: pair[0] === "timeMin" ? "Between" : "When", value: { kind: "text", text: when } });
        continue;
      }
    }
    const shown = fieldValue(value);
    if (shown !== null) {
      fields.push({ label: label(key), value: shown });
    }
  }
  return fields;
}

/**
 * How one value reads.
 * @param value The value.
 * @returns What to show, or null for an empty value worth leaving out.
 */
function fieldValue(value: unknown): CardValue | null {
  if (value === null || value === undefined || value === "") {
    return null;
  }
  if (typeof value === "boolean") {
    return { kind: "text", text: value ? "Yes" : "No" };
  }
  if (typeof value === "number") {
    return { kind: "text", text: String(value) };
  }
  if (typeof value === "string") {
    return { kind: "text", text: readableString(value) };
  }
  if (Array.isArray(value)) {
    return listValue(value);
  }
  if (isRecord(value)) {
    const when = dateOf(value);
    if (when !== null) {
      return { kind: "text", text: formatDate(when) };
    }
    const fields = objectFields(value);
    return fields.length > 0 ? { kind: "fields", fields } : null;
  }
  return { kind: "text", text: String(value) };
}

/**
 * A list: names in a row when every item is a word or a one-name object (`{ email }`), otherwise one group per item.
 * @param items The list.
 * @returns What to show, or null for an empty list.
 */
function listValue(items: readonly unknown[]): CardValue | null {
  if (items.length === 0) {
    return null;
  }
  const names = items.map(chipText);
  if (names.every((name): name is string => name !== null)) {
    return { kind: "chips", items: names };
  }
  const fields: CardField[] = [];
  items.forEach((item, index) => {
    const shown = fieldValue(item);
    if (shown !== null) {
      fields.push({ label: `${index + 1}`, value: shown });
    }
  });
  return fields.length > 0 ? { kind: "fields", fields } : null;
}

/**
 * The short name an item in a list shows as, if it has one.
 * @param item The item.
 * @returns A word, an email, a name, or null when the item needs more room than a chip.
 */
function chipText(item: unknown): string | null {
  if (typeof item === "string" || typeof item === "number") {
    return String(item);
  }
  if (!isRecord(item)) {
    return null;
  }
  const name = typeof item.displayName === "string" ? item.displayName : typeof item.name === "string" ? item.name : null;
  const email = typeof item.email === "string" ? item.email : null;
  const keys = Object.keys(item).filter((key) => !["displayName", "name", "email", "optional", "responseStatus"].includes(key));
  if (keys.length > 0 || (name === null && email === null)) {
    return null;
  }
  if (name !== null && email !== null) {
    return `${name} <${email}>`;
  }
  return `${name ?? email}${item.optional === true ? " (optional)" : ""}`;
}

/**
 * "Thu, Dec 10 · 4:00 – 5:00 PM" for a start and end, or null when they aren't both dates.
 * @param start The start, as an ISO string or a Google `{ dateTime }`/`{ date }` object.
 * @param end The end, the same way.
 * @returns The range in words, or null.
 */
function timeRange(start: unknown, end: unknown): string | null {
  const from = dateOf(start);
  const to = dateOf(end);
  if (from === null || to === null) {
    return null;
  }
  if (from.allDay && to.allDay) {
    return sameDay(from.date, to.date) || to.date.getTime() - from.date.getTime() <= 86_400_000 ? formatDate(from) : `${formatDate(from)} – ${formatDate(to)}`;
  }
  if (sameDay(from.date, to.date)) {
    return `${dayText(from.date)} · ${timeText(from.date, false)} – ${timeText(to.date, true)}`;
  }
  return `${formatDate(from)} – ${formatDate(to)}`;
}

/** A date read from a tool's input, and whether it is a whole day rather than a moment. */
interface ReadDate {
  date: Date;
  allDay: boolean;
}

/**
 * Reads a date from a string like `2026-12-10T16:00:00` or `2026-12-10`, or a Google `{ dateTime }`/`{ date }` object.
 * @param value The value.
 * @returns The date, or null when it isn't one.
 */
function dateOf(value: unknown): ReadDate | null {
  if (isRecord(value)) {
    const keys = Object.keys(value).filter((key) => key !== "timeZone");
    if (keys.length !== 1 || (keys[0] !== "dateTime" && keys[0] !== "date")) {
      return null;
    }
    return dateOf(value[keys[0]]);
  }
  if (typeof value !== "string") {
    return null;
  }
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) {
    return { date: new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])), allDay: true };
  }
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : { date, allDay: false };
}

/**
 * A date in words: "Thu, Dec 10" for a whole day, "Thu, Dec 10 · 4:00 PM" for a moment.
 * @param read The date.
 * @returns The words.
 */
function formatDate(read: ReadDate): string {
  return read.allDay ? dayText(read.date) : `${dayText(read.date)} · ${timeText(read.date, true)}`;
}

/**
 * @param date A date.
 * @returns "Thu, Dec 10", with the year only when it isn't this year.
 */
function dayText(date: Date): string {
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  return date.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year });
}

/**
 * @param date A date.
 * @param withPeriod Whether to end with AM/PM.
 * @returns "4:00 PM", or "4:00" without the period.
 */
function timeText(date: Date, withPeriod: boolean): string {
  const text = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return withPeriod ? text : text.replace(/\s?[AP]M$/i, "");
}

/**
 * @param a A date.
 * @param b Another.
 * @returns Whether they fall on the same calendar day.
 */
function sameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString();
}

/**
 * A string as it should read: a date in words, or HTML turned into plain lines with its links kept as addresses.
 * @param value The string.
 * @returns The readable text.
 */
function readableString(value: string): string {
  const when = dateOf(value);
  if (when !== null) {
    return formatDate(when);
  }
  if (!/<(br|p|div|a|b|i|ul|li|strong|em)\b[^>]*>/i.test(value)) {
    return value;
  }
  return value
    .replace(/<a\b[^>]*href\s*=\s*"([^"]*)"[^>]*>(.*?)<\/a>/gi, (_match, href: string, text: string) => {
      const words = text.replace(/<[^>]+>/g, "").trim();
      return words === "" || words === href ? href : `[${words}](${href})`;
    })
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li)>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * A key in plain words: `addGoogleMeetUrl` → "Google Meet link" from the table, otherwise `startTime` → "Start time".
 * @param key The key.
 * @returns The label.
 */
function label(key: string): string {
  if (Object.hasOwn(LABELS, key)) {
    return LABELS[key];
  }
  const words = key
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * @param value Anything.
 * @returns Whether it's a plain object.
 */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
