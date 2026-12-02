import { DEFAULT_BOT_NAME } from "./botName";

/** Every message the assistant sends starts with this, so nobody takes it for Ryan typing. */
export const BOT_MARK = "🤖";

/**
 * How the assistant introduces itself the first time it posts in a space.
 * @param name The assistant's name, from Settings.
 * @returns The introduction.
 */
export function botIntro(name: string): string {
  return `Hi, I'm ${name}, an AI assistant posting for Ryan.`;
}

/** The longest message body the popup sends, in characters (Google Chat allows 4,096 bytes). */
export const MAX_CHAT_CHARS = 3_000;

/** What a message is for; picked before Opus writes it. */
export type ChatPurpose = "delegate" | "update" | "ticket" | "other";

/** The choices, in the order the popup offers them, with Ryan's own wording. */
export const CHAT_PURPOSES: { id: ChatPurpose; label: string }[] = [
  { id: "delegate", label: "Delegate this task to somebody" },
  { id: "update", label: "Give an update on how it's going" },
  { id: "ticket", label: "Share the Jira ticket that has been created" },
  { id: "other", label: "Other" },
];

/** The longest "Other" instruction, in characters. */
export const MAX_CHAT_NOTE_CHARS = 1_000;

/** What the popup asks Opus for: the purpose, the ticket to share, and the instruction for "Other". */
export interface ChatAsk {
  purpose: ChatPurpose;
  /** The ticket to share, for "ticket"; null otherwise. */
  ticketKey: string | null;
  /** What to say, for "other"; "" otherwise. */
  note: string;
}

/** A Jira ticket that can be shared. */
export interface ChatTicket {
  key: string;
  summary: string;
  url: string;
  /** Whether it's linked to the item (sent from it or named in it), not just one you made lately. */
  onItem: boolean;
}

/**
 * Makes sure a shared ticket's link is in Opus's draft, even if Opus left it out. It runs on the draft only, so if Ryan
 * deletes the link while editing, his edit stands. The text is trimmed so the result still fits MAX_CHAT_CHARS.
 * @param body The message.
 * @param url The ticket's address.
 * @returns The message, with the link at the end when it was missing.
 */
export function withTicketLink(body: string, url: string): string {
  const escaped = url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`${escaped}(?![\\w-])`).test(body)) {
    return body;
  }
  return `${body.slice(0, Math.max(0, MAX_CHAT_CHARS - url.length - 1)).trimEnd()} ${url}`;
}

/**
 * The message as it will be posted: the robot, then the introduction on a first post in that space, then what was
 * written. The popup's preview and the send both use this, so what you approve is what goes out.
 * @param body What Opus wrote, as you edited it.
 * @param firstTime Whether the assistant has never posted in that space.
 * @param name The assistant's name, from Settings.
 * @returns The whole message.
 */
export function composeChatMessage(body: string, firstTime: boolean, name: string = DEFAULT_BOT_NAME): string {
  let text = body.trim();
  if (text.startsWith(BOT_MARK)) {
    text = text.slice(BOT_MARK.length).trim();
  }
  if (firstTime && !introducesItself(text, name)) {
    text = `${botIntro(name)} ${text}`;
  }
  return `${BOT_MARK} ${text}`;
}

/**
 * Whether a message already introduces the assistant ("I'm RyanBot", "this is RyanBot", "RyanBot here", "my name is
 * RyanBot", "meet RyanBot"), so the automatic introduction would say it twice. A passing mention like "RyanBot will
 * follow up" isn't an introduction.
 * @param text The message.
 * @param name The assistant's name.
 * @returns Whether it introduces itself.
 */
function introducesItself(text: string, name: string): boolean {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const before = `(?:^|\\W)(?:I(?:'|’| a)m|this is|it(?:'|’)s|my name is|meet)\\s+${escaped}(?!\\w)`;
  const after = `(?:^|\\W)${escaped}\\s+here(?!\\w)`;
  return new RegExp(`${before}|${after}`, "i").test(text);
}
