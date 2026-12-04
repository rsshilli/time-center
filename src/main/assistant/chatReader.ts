import type { ChatMessage, ChatSpace, GoogleChat } from "../todos/googleChat";

/** How many days back a conversation is read when RyanBot doesn't say. */
export const DEFAULT_CHAT_DAYS = 14;

/** The furthest back RyanBot may read. */
export const MAX_CHAT_DAYS = 90;

/** How many messages are read when RyanBot doesn't say, and the most it may ask for. */
export const DEFAULT_CHAT_MESSAGES = 60;
export const MAX_CHAT_MESSAGES = 300;

/** How many of your recent conversations are listed when RyanBot doesn't name one. */
const LISTED_SPACES = 30;

/** A message's text is cut to this many characters, so one long paste can't crowd out the rest. */
const MAX_MESSAGE_CHARS = 2_000;

/** A day in milliseconds. */
const DAY_MS = 24 * 60 * 60 * 1000;

/** What reading needs from Google Chat. */
export type ChatReader = Pick<GoogleChat, "unavailable" | "findPeople" | "directMessageWith" | "listSpaces" | "getSpace" | "readMessages">;

/** What to read: whose conversation, how far back, how many messages. */
export interface ChatReadRequest {
  /** A person's name or email, a room's name, or "spaces/…"; null lists your recent conversations. */
  with: string | null;
  days: number;
  limit: number;
}

/**
 * Reads one of your Google Chat conversations for RyanBot: your direct message with a person, or a room or group chat
 * by name. With no name, lists your recent conversations so RyanBot can pick one.
 * @param chat Google Chat, as you.
 * @param request Whose conversation, how many days back and how many messages.
 * @param now The current time.
 * @returns The conversation as text, oldest message first, or the list.
 */
export async function readChat(chat: ChatReader, request: ChatReadRequest, now: number): Promise<string> {
  const unavailable = chat.unavailable();
  if (unavailable) {
    throw new Error(`Google Chat isn't set up: ${unavailable}.`);
  }
  if (request.with === null || request.with.trim() === "") {
    return listConversations(await chat.listSpaces());
  }
  const [space, ...others] = await findConversations(chat, request.with.trim());
  if (!space) {
    // A nickname ("Nate") won't match the name Chat has ("Nathaniel Mason"), so the list lets RyanBot pick and ask again.
    const missed = `No Google Chat conversation matches "${request.with.trim()}". If one below is who was meant (a nickname or a different spelling), call read_chat again with its exact name.`;
    return `${missed}\n${listConversations(await chat.listSpaces())}`;
  }
  const days = clamp(request.days, 1, MAX_CHAT_DAYS, DEFAULT_CHAT_DAYS);
  const limit = clamp(request.limit, 1, MAX_CHAT_MESSAGES, DEFAULT_CHAT_MESSAGES);
  const messages = await chat.readMessages(space.name, now - days * DAY_MS, limit);
  const also = others.length > 0 ? `\nOther matches (ask for one by its exact name): ${others.map(labelOf).join("; ")}.` : "";
  return `${describeConversation(space, messages, days, limit)}${also}`;
}

/**
 * Your recent conversations, as a list RyanBot can pick from.
 * @param spaces Your spaces, most recent first.
 * @returns The list as text.
 */
function listConversations(spaces: ChatSpace[]): string {
  if (spaces.length === 0) {
    return "You have no Google Chat conversations.";
  }
  const shown = spaces.slice(0, LISTED_SPACES);
  return [`Your ${shown.length} most recently active Google Chat conversations:`, ...shown.map((space) => `- ${labelOf(space)}`)].join("\n");
}

/**
 * The conversations a name could mean: a direct message with each person it matches first, then rooms and group chats
 * whose name contains every word of it.
 * @param chat Google Chat.
 * @param query A name, email, room name or "spaces/…".
 * @returns The matches, best first, each once.
 */
async function findConversations(chat: ChatReader, query: string): Promise<ChatSpace[]> {
  if (query.startsWith("spaces/")) {
    const space = await chat.getSpace(query);
    return space ? [space] : [];
  }
  const people = await chat.findPeople(query);
  const directMessages = await Promise.all(
    people.slice(0, 3).map(async (person) => {
      const space = await chat.directMessageWith(person.email).catch(() => null);
      return space ? { ...space, label: person.name } : null;
    }),
  );
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const named = (await chat.listSpaces()).filter((space) => words.every((word) => space.label.toLowerCase().includes(word)));
  const seen = new Set<string>();
  return [...directMessages.filter((space): space is ChatSpace => space !== null), ...named].filter((space) => {
    if (seen.has(space.name)) {
      return false;
    }
    seen.add(space.name);
    return true;
  });
}

/**
 * A conversation as text: what it is, what was read, then each message with its time and author.
 * @param space The conversation.
 * @param messages Its messages, oldest first.
 * @param days How many days back were read.
 * @param limit The most messages read.
 * @returns The text.
 */
function describeConversation(space: ChatSpace, messages: ChatMessage[], days: number, limit: number): string {
  const head = `Google Chat: ${labelOf(space)} (${space.name}). Messages from the last ${days} days, oldest first`;
  if (messages.length === 0) {
    return `${head}: none.`;
  }
  const cut = messages.length >= limit ? `; only the newest ${limit} were read, so older ones may be missing` : "";
  const threaded = space.kind === "room" && new Set(messages.map((message) => message.thread)).size > 1;
  const lines = messages.map((message) => {
    const thread = threaded && message.thread ? ` [thread ${message.thread.split("/").pop()}]` : "";
    const text = message.text.length > MAX_MESSAGE_CHARS ? `${message.text.slice(0, MAX_MESSAGE_CHARS - 1)}…` : message.text;
    return `${when(message.at)} · ${message.sender}${thread}: ${text}`;
  });
  return [`${head} (${messages.length}${cut}):`, ...lines].join("\n");
}

/**
 * @param space A conversation.
 * @returns Its name and kind, e.g. "Jane Doe (direct message)".
 */
function labelOf(space: ChatSpace): string {
  const kind = space.kind === "dm" ? "direct message" : space.kind === "group" ? "group chat" : "room";
  return `${space.label} (${kind})`;
}

/**
 * @param at A time in milliseconds.
 * @returns It as a short local date and time, e.g. "Thu Dec 3, 10:42 AM".
 */
function when(at: number): string {
  return new Date(at).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/**
 * @param value What RyanBot asked for.
 * @param min The smallest allowed.
 * @param max The largest allowed.
 * @param fallback Used when it isn't a number.
 * @returns A whole number within the limits.
 */
function clamp(value: number, min: number, max: number, fallback: number): number {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, Math.floor(value))) : fallback;
}
