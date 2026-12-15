import type { AssistantAttachment } from "./attachments";

/** The longest message you can send RyanBot, in characters. */
export const MAX_ASSISTANT_MESSAGE_CHARS = 8_000;

/** How many saved conversations the list shows. */
export const CONVERSATIONS_SHOWN = 60;

/** The longest conversation title kept. */
export const MAX_TITLE_CHARS = 140;

/** A saved conversation with RyanBot, for the list down the side. */
export interface AssistantConversation {
  id: number;
  title: string;
  createdAt: number;
  updatedAt: number;
  /** The recurring task that writes into it, or null for one you started. */
  taskId: number | null;
  /** YOLO: RyanBot runs everything without asking, except what other people would see. */
  yolo: boolean;
  /** Kept at the top of the list. */
  pinned: boolean;
  /** The Claude model that writes its replies. */
  model: AssistantModel;
  /** The main chat: always at the top, where RyanBot posts check-ins and reminders; it can't be deleted. */
  main: boolean;
  /** Whether it has a reply you haven't looked at yet. */
  unread: boolean;
}

/** A side chat that needs Ryan, as RyanBot's check-in is told about it. */
export interface ChatNeedingYou {
  id: number;
  title: string;
  /** Cards waiting for his OK. */
  waiting: number;
  /** Whether it has a reply he hasn't looked at. */
  unread: boolean;
}

/** The Claude models a chat can run on, by the alias `claude --model` takes for the latest of each, strongest first. */
export const ASSISTANT_MODELS = ["fable", "opus", "sonnet", "haiku"] as const;

/** One of ASSISTANT_MODELS. */
export type AssistantModel = (typeof ASSISTANT_MODELS)[number];

/** What every new chat runs on. */
export const DEFAULT_ASSISTANT_MODEL: AssistantModel = "opus";

/** The name shown for each model, with a hint at what it is for. */
export const ASSISTANT_MODEL_LABELS: Record<AssistantModel, string> = {
  opus: "Opus",
  fable: "Fable",
  sonnet: "Sonnet",
  haiku: "Haiku",
};

/**
 * Reads a model sent over IPC or stored in the database.
 * @param value The value.
 * @returns It, when it is one of ASSISTANT_MODELS.
 * @throws When it is anything else.
 */
export function assertAssistantModel(value: unknown): AssistantModel {
  if (typeof value === "string" && (ASSISTANT_MODELS as readonly string[]).includes(value)) {
    return value as AssistantModel;
  }
  throw new Error("That isn't a model RyanBot can use.");
}

/** Something RyanBot did while answering, shown as a line under its reply. */
export interface AssistantStep {
  /** e.g. "Added a TODO: Call Jane about the CAPA". */
  label: string;
  /** Whether it can be undone from the chat (a change to your TODOs). */
  undoable: boolean;
  /** Whether it has been undone. */
  undone: boolean;
  /** The saved message holding it and its place there, which Undo names. */
  messageId: number;
  index: number;
}

/** What an approval card would do once you press Approve; "permission" lets a Claude Code tool call go ahead. */
export type ApprovalKind = "chat" | "move-ticket" | "jira-draft" | "permission";

/** Where an approval card is up to. */
export type ApprovalState = "waiting" | "sending" | "done" | "declined" | "failed";

/** Something RyanBot wants to do that other people would see, waiting for your OK. */
export interface AssistantApproval {
  id: number;
  kind: ApprovalKind;
  /** e.g. "Send a Google Chat message to Jane Doe (direct message)". */
  title: string;
  /** The message to send, which you can edit before approving; null when there's nothing to edit. */
  text: string | null;
  state: ApprovalState;
  /** What happened: where it went, or why it failed. */
  result: string | null;
  /** A link to what was made, when there is one. */
  url: string | null;
  /** For a Chat message, whether it's the first post there, so the card previews the introduction added to it. */
  firstTime: boolean;
  /** For an Allow card, whether it offers "Always allow": in this chat for a connector tool, for good for a command. */
  canAlways: boolean;
  /** For a command card, the commands "Always allow" adds for good (e.g. ["gh pr view"]); null otherwise. */
  alwaysRules: string[] | null;
}

/** One turn shown in a conversation: something you said, or RyanBot's reply with what it did. */
export interface AssistantTurn {
  /** The row it starts at, which undo and approvals point back to. */
  id: number;
  role: "user" | "assistant";
  text: string;
  at: number;
  steps: AssistantStep[];
  approvals: AssistantApproval[];
  /** Why the reply failed, or null. */
  error: string | null;
  /** Whether a recurring task sent it rather than you. */
  scheduled: boolean;
  /** Files you attached to the message; always empty on a reply. */
  attachments: AssistantAttachment[];
  /** Next steps a reply offers to take, each shown as a button that sends it as your next message; empty otherwise. */
  nextSteps: string[];
  /** For a message you sent while RyanBot was answering: whether it has read it yet; null otherwise. */
  nudge: NudgeState | null;
  /** The emoji the other side reacted with: yours on a reply, RyanBot's on your message; null when none. */
  reaction: string | null;
  /** A reply's text, steps and cards in the order they happened, so each card sits where it was asked; empty on yours. */
  parts: AssistantPart[];
}

/** One piece of a reply, in order: some text, a run of steps, or a card. */
export type AssistantPart =
  | { kind: "text"; text: string }
  | { kind: "steps"; steps: AssistantStep[] }
  | { kind: "approval"; approval: AssistantApproval };

/** The reactions you can leave on one of RyanBot's replies. */
export const REACTIONS = ["👍", "🔥", "👎", "❤️", "😂", "🤔"] as const;

/** One of the reactions you can leave. */
export type Reaction = (typeof REACTIONS)[number];

/** A message sent while RyanBot was answering: waiting to be read, or read. */
export type NudgeState = "waiting" | "read";

/** A conversation with everything said in it. */
export interface AssistantThread {
  conversation: AssistantConversation;
  turns: AssistantTurn[];
  /** Whether RyanBot is still working on a reply. */
  busy: boolean;
  /** Whether RyanBot is thinking about a reaction you just left and hasn't written anything yet. */
  answeringReaction?: boolean;
}

/** How often a recurring task runs. */
export type ScheduleKind = "once" | "daily" | "weekdays" | "weekly";

/** When a recurring task runs, in local time. */
export interface TaskSchedule {
  kind: ScheduleKind;
  /** "HH:MM", 24-hour, local time. */
  time: string;
  /** 0 (Sunday) to 6 (Saturday), for "weekly"; null otherwise. */
  weekday: number | null;
  /** The day, "YYYY-MM-DD", for "once"; null otherwise. */
  date: string | null;
}

/** Something RyanBot does for you on a schedule, like Muse's Upcoming. */
export interface AssistantTask {
  id: number;
  title: string;
  /** What RyanBot is asked each time. */
  prompt: string;
  schedule: TaskSchedule;
  /** When it runs next; null once a one-off has run. */
  nextRunAt: number | null;
  lastRunAt: number | null;
  /** The conversation its answers go into, or null before its first run. */
  conversationId: number | null;
  paused: boolean;
}

/** Days of the week as RyanBot and the Upcoming list name them. */
export const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/**
 * Checks a schedule's fields, so neither Opus nor a stored row can make a task that never runs or runs at
 * a time that doesn't exist.
 * @param value The schedule as given.
 * @returns The schedule.
 */
export function assertSchedule(value: unknown): TaskSchedule {
  if (typeof value !== "object" || value === null) {
    throw new Error("Give the schedule: how often, and at what time.");
  }
  const { kind, time, weekday, date } = value as Record<string, unknown>;
  if (kind !== "once" && kind !== "daily" && kind !== "weekdays" && kind !== "weekly") {
    throw new Error('The schedule must be "once", "daily", "weekdays" or "weekly".');
  }
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error('Give the time as "HH:MM", 24-hour.');
  }
  const day = kind === "weekly" ? weekday : null;
  if (kind === "weekly" && (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6)) {
    throw new Error("Give the weekday as 0 (Sunday) to 6 (Saturday).");
  }
  const once = kind === "once" ? date : null;
  if (kind === "once" && (typeof once !== "string" || !isRealDate(once))) {
    throw new Error('Give the day as "YYYY-MM-DD".');
  }
  return { kind, time, weekday: day as number | null, date: once as string | null };
}

/**
 * When a task runs next, strictly after a moment.
 * @param schedule The task's schedule.
 * @param after The moment (usually now, or the run that just happened).
 * @returns The next run, or null for a one-off whose time has passed.
 */
export function nextRunTime(schedule: TaskSchedule, after: number): number | null {
  const [hours, minutes] = schedule.time.split(":").map(Number);
  if (schedule.kind === "once") {
    const [year, month, day] = (schedule.date ?? "").split("-").map(Number);
    const at = new Date(year, month - 1, day, hours, minutes).getTime();
    return at > after ? at : null;
  }
  const candidate = new Date(after);
  candidate.setHours(hours, minutes, 0, 0);
  // Eight days covers every weekly day; the loop moves by calendar day, so clock changes keep the local time.
  for (let tries = 0; tries < 8; tries++) {
    if (candidate.getTime() > after && runsOn(schedule, candidate.getDay())) {
      return candidate.getTime();
    }
    candidate.setDate(candidate.getDate() + 1);
    candidate.setHours(hours, minutes, 0, 0);
  }
  return null;
}

/**
 * Says a schedule in words for the Upcoming list.
 * @param schedule The schedule.
 * @returns e.g. "Weekdays at 5:00 PM" or "Once, Tue, Dec 8 at 9:30 AM".
 */
export function describeSchedule(schedule: TaskSchedule): string {
  const [hours, minutes] = schedule.time.split(":").map(Number);
  const clock = new Date(2000, 0, 1, hours, minutes).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  if (schedule.kind === "daily") {
    return `Every day at ${clock}`;
  }
  if (schedule.kind === "weekdays") {
    return `Weekdays at ${clock}`;
  }
  if (schedule.kind === "weekly") {
    return `${WEEKDAYS[schedule.weekday ?? 0]}s at ${clock}`;
  }
  const [year, month, day] = (schedule.date ?? "").split("-").map(Number);
  const date = new Date(year, month - 1, day).toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `Once, ${date} at ${clock}`;
}

/**
 * A conversation's title from its first message: the first line, cut to fit the list.
 * @param text The first thing you said.
 * @returns The title.
 */
export function titleFrom(text: string): string {
  const line = text.trim().split("\n")[0].trim();
  if (line === "") {
    return "New chat";
  }
  return line.length > MAX_TITLE_CHARS ? `${line.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}…` : line;
}

/**
 * Whether a schedule runs on a day of the week.
 * @param schedule The schedule.
 * @param weekday 0 (Sunday) to 6 (Saturday).
 * @returns True when it runs that day.
 */
function runsOn(schedule: TaskSchedule, weekday: number): boolean {
  if (schedule.kind === "weekdays") {
    return weekday >= 1 && weekday <= 5;
  }
  if (schedule.kind === "weekly") {
    return weekday === schedule.weekday;
  }
  return true;
}

/**
 * Whether "YYYY-MM-DD" is a day that exists.
 * @param value The text.
 * @returns True for a real date.
 */
function isRealDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) {
    return false;
  }
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}
