import type { HaikuClient } from "../calendar/BedrockHaiku";
import type { Store } from "../store/Store";
import {
  CHAT_PURPOSES,
  type ChatAsk,
  type ChatTicket,
  MAX_CHAT_CHARS,
  MAX_CHAT_NOTE_CHARS,
  composeChatMessage,
  withTicketLink,
} from "../../shared/chatMessage";
import { BOT_NAME_SETTING, readBotName } from "../../shared/botName";
import type { ChatDestination, ChatDraft, Todo, TodoSent } from "../../shared/ipc";
import type { ChatApi, ChatPerson, ChatSpace } from "./googleChat";
import type { TodoAction } from "./todoIpc";

/** Where the spaces RyanBot has posted in are kept in the settings table, as a JSON list. */
export const CHAT_POSTED_KEY = "chat.botSpaces";

/** The most places offered besides Opus's pick. */
export const MAX_ALTERNATIVES = 4;

/** How far back "tickets you created lately" goes, in days. */
export const RECENT_TICKET_DAYS = 14;

/** The most of an item's own tickets that are offered. */
const MAX_ITEM_TICKETS = 5;

/** The most keys from an item that are looked up in Jira, so a few look-alikes can't push a real ticket out. */
const MAX_ITEM_LOOKUPS = 10;

/** Things that look like Jira keys in text but are standards or names, e.g. "UTF-8", "SHA-256", "COVID-19". */
const NOT_TICKET_PREFIXES = /^(?:[A-Z]|UTF|SHA|MD|ISO|IEC|RFC|COVID|CVE|TLS|SSL|MP|ICH|USP|EN|ANSI|IEEE|GMP)-/;

/** A Jira key anywhere in text, e.g. "QI-16810". */
const TICKET_IN_TEXT = /\b[A-Z][A-Z0-9_]*-\d+\b/g;

/** A Jira ticket address, for the key at its end. */
const TICKET_URL = /\/browse\/([A-Z][A-Z0-9_]*-\d+)$/;

/** What Opus is told to write for each purpose. */
const PURPOSE_RULES: Record<ChatAsk["purpose"], string> = {
  delegate:
    "Purpose: delegate this task. Pick the person best placed to take it on (never Ryan himself), say what the task is with one line of context, and ask them to confirm they'll take it.",
  update: "Purpose: a short status update for whoever is waiting on this task. Say what's done and what's next, using only the facts given.",
  ticket:
    "Purpose: share the Jira ticket created for this task with whoever needs it. Name the ticket's key and summary and include its link exactly as given.",
  other: "Purpose: Ryan says what the message should say, below. Follow it.",
};

/** How long Opus's reply may be. */
const MAX_TOKENS = 1_500;

/** The tool Opus answers through. */
const TOOL_NAME = "record_chat_message";

/** What the Chat popup reads and does. */
export interface ChatHandoffDependencies {
  chat: ChatApi;
  /** Opus on Bedrock. */
  model: Pick<HaikuClient, "invoke">;
  settings: Pick<Store, "getSetting" | "setSetting">;
  /** The item and what was said on its call, as text for Opus. */
  context(todo: Todo): string;
  /** Jira: the tickets you created lately, and one ticket by key (which throws when it isn't one). */
  jira: {
    recentTickets(days: number): Promise<{ key: string; summary: string; url: string }[]>;
    readTicket(key: string): Promise<{ key: string; summary: string; url: string; status: string }>;
  };
}

/**
 * The tickets "Share the Jira ticket" offers: those linked to the item (sent from it, or named in its text) first,
 * then the ones you created in the last RECENT_TICKET_DAYS. Never throws: without Jira it offers what the item says.
 * @param deps Jira.
 * @param todo The item.
 * @returns The tickets, each once.
 */
export async function listChatTickets(deps: Pick<ChatHandoffDependencies, "jira">, todo: Todo): Promise<ChatTicket[]> {
  const fromSends = todo.sent.flatMap((sent) => {
    const key = sent.url?.match(TICKET_URL)?.[1];
    return key && sent.url ? [{ key, summary: key, url: sent.url, onItem: true }] : [];
  });
  const named = [...new Set(todo.markdown.match(TICKET_IN_TEXT) ?? [])].filter(
    (key) => !fromSends.some((ticket) => ticket.key === key) && !NOT_TICKET_PREFIXES.test(key),
  );
  const keys = [...fromSends.map((ticket) => ticket.key), ...named].slice(0, MAX_ITEM_LOOKUPS);
  const found = await Promise.all(
    keys.map(async (key) => {
      const read = await deps.jira.readTicket(key).catch(() => null);
      const sent = fromSends.find((ticket) => ticket.key === key);
      if (read) {
        return { key, summary: read.summary, url: read.url, onItem: true };
      }
      // A key the item names that Jira doesn't know (e.g. "ISO-9001") isn't offered.
      return sent ?? null;
    }),
  );
  const recent = await deps.jira.recentTickets(RECENT_TICKET_DAYS).catch(() => []);
  const onItem = found.filter((ticket): ticket is ChatTicket => ticket !== null).slice(0, MAX_ITEM_TICKETS);
  const tickets = [...onItem, ...recent.map((ticket) => ({ ...ticket, onItem: false }))];
  return tickets.filter((ticket, index) => tickets.findIndex((other) => other.key === ticket.key) === index);
}

/**
 * Checks what the popup asked for.
 * @param value What the window sent.
 * @returns The ask.
 */
export function assertChatAsk(value: unknown): ChatAsk {
  const ask = (value ?? {}) as Partial<ChatAsk>;
  if (!CHAT_PURPOSES.some((purpose) => purpose.id === ask.purpose)) {
    throw new Error("Pick what the message is for.");
  }
  const purpose = ask.purpose as ChatAsk["purpose"];
  if (purpose === "ticket" && (typeof ask.ticketKey !== "string" || !/^[A-Z][A-Z0-9_]*-\d+$/.test(ask.ticketKey))) {
    throw new Error("Pick the Jira ticket to share.");
  }
  if (purpose === "other" && (typeof ask.note !== "string" || ask.note.trim() === "" || ask.note.length > MAX_CHAT_NOTE_CHARS)) {
    throw new Error(`Say what the message should say, in up to ${MAX_CHAT_NOTE_CHARS.toLocaleString()} characters.`);
  }
  return {
    purpose,
    ticketKey: purpose === "ticket" ? (ask.ticketKey as string) : null,
    note: purpose === "other" ? (ask.note as string).trim() : "",
  };
}

/**
 * The menu entry that opens the Chat popup.
 * @param deps What the popup reads and does.
 * @returns The action.
 */
export function chatAction(deps: Pick<ChatHandoffDependencies, "chat">): TodoAction {
  return {
    id: "chat",
    label: "Send a Google Chat message…",
    dialog: "chat",
    unavailable: () => deps.chat.unavailable(),
    run: () => Promise.reject(new Error("Chat messages are sent from the popup.")),
  };
}

/**
 * Has Opus pick who an item's message goes to and write it for the purpose you picked. Nothing is sent: the popup
 * shows the draft first.
 * @param deps What the popup reads and does.
 * @param todo The item.
 * @param askValue What the popup asked for: the purpose, the ticket or the instruction.
 * @returns The draft. Its destination is null when Opus named nobody who could be found.
 */
export async function draftChat(deps: ChatHandoffDependencies, todo: Todo, askValue: unknown): Promise<ChatDraft> {
  const ask = assertChatAsk(askValue);
  const unavailable = deps.chat.unavailable();
  if (unavailable) {
    throw new Error(unavailable);
  }
  const ticket = ask.ticketKey ? await readAskedTicket(deps, todo, ask.ticketKey) : null;
  const spaces = await deps.chat.listSpaces();
  const reply = await deps.model.invoke(chatRequest(`${deps.context(todo)}\n\n${purposeLines(todo, ask, ticket)}`, spaces));
  const parsed = parseChatPick(reply);
  const pick = ticket ? { ...parsed, message: withTicketLink(parsed.message, ticket.url) } : parsed;
  // Resolved in Opus's order, so its pick stays first and its reason stays with it.
  const resolved = await Promise.all([pick.destination, ...pick.alternatives].map((choice) => resolveChoice(deps.chat, spaces, choice)));
  const destinations = await withFirstTime(deps, dedupe(resolved.filter((place): place is ChatDestination => place !== null)));
  return {
    destination: destinations[0] ?? null,
    alternatives: destinations.slice(1, 1 + MAX_ALTERNATIVES),
    why: resolved[0] !== null ? pick.why : "",
    body: pick.message,
  };
}

/**
 * Looks people up in the directory, as places a message can go: your direct message with them when there is one.
 * @param deps The Chat client and the record of where RyanBot has posted.
 * @param query What you typed.
 * @returns Up to 5 places.
 */
export async function findChatPeople(deps: Pick<ChatHandoffDependencies, "chat" | "settings">, query: unknown): Promise<ChatDestination[]> {
  if (typeof query !== "string" || query.trim().length < 2 || query.length > 200) {
    throw new Error("Type at least two letters of a name.");
  }
  const people = await deps.chat.findPeople(query.trim(), { anyEmail: true });
  const places = await Promise.all(
    people.map(async (person) => {
      const space = await deps.chat.directMessageWith(person.email).catch(() => null);
      return space ? spaceDestination({ ...space, label: person.name }) : personDestination(person);
    }),
  );
  return withFirstTime(deps, dedupe(places));
}

/**
 * Sends the message you approved. The destination is checked again here, so the window can only send to a space
 * you're in or a person's email; the robot and, on a first post, the introduction are added here too. The
 * introduction goes in when the preview showed it or a fresh check says it's a first post, so it's never dropped
 * from what you approved.
 * @param deps What the popup reads and does.
 * @param destinationId The destination's id, from the draft or a search.
 * @param body The message as you edited it.
 * @param shownFirstTime Whether the preview you approved had the introduction.
 * @returns Where it went.
 */
export async function sendChat(
  deps: Pick<ChatHandoffDependencies, "chat" | "settings">,
  destinationId: unknown,
  body: unknown,
  shownFirstTime: unknown,
): Promise<Omit<TodoSent, "at" | "action">> {
  const unavailable = deps.chat.unavailable();
  if (unavailable) {
    throw new Error(unavailable);
  }
  if (typeof body !== "string" || body.trim() === "" || body.length > MAX_CHAT_CHARS) {
    throw new Error(`Write the message, in up to ${MAX_CHAT_CHARS.toLocaleString()} characters.`);
  }
  const space = await openDestination(deps.chat, destinationId);
  const firstTime = shownFirstTime === true || (await isFirstTime(deps, space.name));
  await deps.chat.send(space.name, composeChatMessage(body, firstTime, readBotName(deps.settings.getSetting(BOT_NAME_SETTING))));
  rememberPosted(deps.settings, space.name);
  return { label: `Google Chat · ${space.label}`, url: chatUrl(space) };
}

/**
 * The Messages API request: the spaces Opus may pick from, the item, and how to write the message.
 * @param context The item and its call.
 * @param spaces Your recent spaces.
 * @returns The request body.
 */
export function chatRequest(context: string, spaces: ChatSpace[]): object {
  const list = spaces.map((space) => `${space.name} | ${space.kind} | ${space.label}`).join("\n");
  return {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: MAX_TOKENS,
    system: [
      "You write a short Google Chat message that RyanBot, Ryan's AI assistant, will post for Ryan about one of his TODOs, and you pick who it goes to.",
      "The message: one to three short sentences, plain and direct, no greeting padding and no sign-off. Write as Ryan's assistant on his behalf (for example \"Ryan asked me to check…\").",
      "Don't start with a robot emoji and don't introduce yourself: both are added for you. Use only facts from the TODO, the call, the ticket and Ryan's own instruction; never invent dates, numbers or promises.",
      "The destination: prefer a space from the list whose name or people match who the TODO is about, giving its spaces/… name. If it's for one person with no direct message in the list, give their full name as person instead.",
      `Up to ${MAX_ALTERNATIVES} alternatives, in the same form, best first. Answer only by calling the ${TOOL_NAME} tool, once, with no other text.`,
    ].join("\n"),
    tools: [
      {
        name: TOOL_NAME,
        description: "Records who the message goes to and the message.",
        input_schema: {
          type: "object",
          properties: {
            destination: choiceSchema(),
            alternatives: { type: "array", items: choiceSchema(), maxItems: MAX_ALTERNATIVES },
            why: { type: "string", description: "One sentence: why this destination." },
            message: { type: "string", description: "The message, without the robot or an introduction." },
          },
          required: ["destination", "alternatives", "why", "message"],
        },
      },
    ],
    // Forced: ClaudeCode turns a forced tool into the answer's schema. Left to choose ("auto"), the action-item scan's
    // Sonnet answered in prose and every scan failed (2026-12-14), so this draft is forced the same way.
    tool_choice: { type: "tool", name: TOOL_NAME },
    messages: [{ role: "user", content: `Your recent Google Chat spaces (name | kind | label):\n${list || "(none)"}\n\n${context}` }],
  };
}

/**
 * What the message is for, as Opus is told it: the purpose's rule, and the facts that purpose needs.
 * @param todo The item.
 * @param ask The purpose, ticket and instruction.
 * @param ticket The ticket to share, read from Jira, or null.
 * @returns The lines.
 */
export function purposeLines(todo: Todo, ask: ChatAsk, ticket: { key: string; summary: string; url: string; status: string } | null): string {
  const lines = [PURPOSE_RULES[ask.purpose]];
  if (ask.purpose === "update") {
    const steps = todo.markdown.match(/^[ \t]*(?:[-*+]|\d+[.)]) \[[ xX]\]/gm) ?? [];
    const doneSteps = steps.filter((step) => /\[[xX]\]/.test(step)).length;
    lines.push(`The item is ${todo.doneAt === null ? "not done yet" : "done"}.`);
    if (steps.length > 0) {
      lines.push(`${doneSteps} of ${steps.length} of its steps are ticked.`);
    }
    if (todo.sent.length > 0) {
      lines.push(`Already sent to: ${todo.sent.map((sent) => sent.label).join("; ")}.`);
    }
  }
  if (ticket) {
    lines.push(`The ticket: ${ticket.key} "${ticket.summary}" (${ticket.status || "status unknown"}), ${ticket.url}`);
  }
  if (ask.purpose === "other") {
    lines.push(`What Ryan wants it to say: ${ask.note}`);
  }
  return lines.join("\n");
}

/** One place, as Opus names it. */
export interface ChatChoice {
  space: string | null;
  person: string | null;
}

/**
 * Reads Opus's answer. It's model output, so every field is checked and anything else is dropped.
 * @param reply The Messages API reply.
 * @returns The pick.
 */
export function parseChatPick(reply: unknown): { destination: ChatChoice; alternatives: ChatChoice[]; why: string; message: string } {
  const content = (reply as { content?: { type?: string; name?: string; input?: unknown }[] } | null)?.content ?? [];
  const call = content.find((block) => block.type === "tool_use" && block.name === TOOL_NAME);
  const input = (call?.input ?? null) as { destination?: unknown; alternatives?: unknown; why?: unknown; message?: unknown } | null;
  if (!input || typeof input.message !== "string" || input.message.trim() === "") {
    throw new Error("Opus didn't write a message. Try again.");
  }
  return {
    destination: readChoice(input.destination),
    alternatives: Array.isArray(input.alternatives) ? input.alternatives.slice(0, MAX_ALTERNATIVES).map(readChoice) : [],
    why: typeof input.why === "string" ? input.why.trim().slice(0, 300) : "",
    message: input.message.trim().slice(0, MAX_CHAT_CHARS),
  };
}

/**
 * The address that opens a space in Google Chat.
 * @param space The space.
 * @returns The link.
 */
export function chatUrl(space: ChatSpace): string {
  const id = space.name.replace(/^spaces\//, "");
  return space.kind === "room" ? `https://chat.google.com/room/${id}` : `https://chat.google.com/dm/${id}`;
}

/**
 * Reads the ticket picked to share. When Jira can't be reached, a ticket the item was sent to still works from the
 * link recorded at the send, the same way listChatTickets offered it.
 * @param deps Jira.
 * @param todo The item.
 * @param key The ticket's key.
 * @returns The ticket.
 */
async function readAskedTicket(
  deps: Pick<ChatHandoffDependencies, "jira">,
  todo: Todo,
  key: string,
): Promise<{ key: string; summary: string; url: string; status: string }> {
  try {
    return await deps.jira.readTicket(key);
  } catch (error) {
    const sent = todo.sent.find((entry) => entry.url?.match(TICKET_URL)?.[1] === key);
    if (sent?.url) {
      return { key, summary: key, url: sent.url, status: "" };
    }
    throw error;
  }
}

/**
 * The schema of one place in Opus's answer.
 * @returns The JSON schema.
 */
function choiceSchema(): object {
  return {
    type: "object",
    properties: {
      space: { type: ["string", "null"], description: "A spaces/… name from the list." },
      person: { type: ["string", "null"], description: "A person's full name, when no space in the list fits." },
    },
    required: ["space", "person"],
  };
}

/**
 * Reads one place from Opus's answer.
 * @param value What Opus gave.
 * @returns The place; both fields null when it gave nothing usable.
 */
function readChoice(value: unknown): ChatChoice {
  const choice = (value ?? {}) as { space?: unknown; person?: unknown };
  const space = typeof choice.space === "string" && /^spaces\/[\w-]+$/.test(choice.space.trim()) ? choice.space.trim() : null;
  const person = typeof choice.person === "string" && choice.person.trim().length >= 2 ? choice.person.trim().slice(0, 100) : null;
  return { space, person };
}

/**
 * Turns one of Opus's places into a real one: a space only if it's one of yours, a person only if they're in one of
 * your spaces (so an email read out on a call can't become the pick), and then your direct message with them when
 * you have one.
 * @param chat The Chat client.
 * @param spaces Your recent spaces.
 * @param choice What Opus named.
 * @returns The place, or null when it isn't one.
 */
async function resolveChoice(chat: ChatApi, spaces: ChatSpace[], choice: ChatChoice): Promise<ChatDestination | null> {
  const space = choice.space ? spaces.find((candidate) => candidate.name === choice.space) : undefined;
  if (space) {
    return spaceDestination(space);
  }
  if (!choice.person) {
    return null;
  }
  const [person] = await chat.findPeople(choice.person).catch(() => []);
  if (!person) {
    return null;
  }
  const direct = await chat.directMessageWith(person.email).catch(() => null);
  return direct ? spaceDestination({ ...direct, label: person.name }) : personDestination(person);
}

/**
 * The space a destination id names, opening a direct message with a person who has none yet.
 * @param chat The Chat client.
 * @param destinationId "space:spaces/…" or "person:email".
 * @returns The space.
 */
async function openDestination(chat: ChatApi, destinationId: unknown): Promise<ChatSpace> {
  if (typeof destinationId !== "string") {
    throw new Error("Pick who the message goes to.");
  }
  if (destinationId.startsWith("space:")) {
    const space = await chat.getSpace(destinationId.slice("space:".length));
    if (!space) {
      throw new Error("You aren't in that space.");
    }
    return space;
  }
  if (destinationId.startsWith("person:")) {
    const email = destinationId.slice("person:".length);
    const [person] = (await chat.findPeople(email, { anyEmail: true })).filter((candidate) => candidate.email.toLowerCase() === email.toLowerCase());
    if (!person) {
      throw new Error("That isn't an email address.");
    }
    return (await chat.directMessageWith(person.email)) ?? chat.openDirectMessage(person);
  }
  throw new Error("Pick who the message goes to.");
}

/**
 * A space as a place to send to.
 * @param space The space.
 * @returns The destination; firstTime is filled in by withFirstTime.
 */
function spaceDestination(space: ChatSpace): ChatDestination {
  const kind = space.kind === "room" ? "room" : space.kind === "dm" ? "direct message" : "group chat";
  return { id: `space:${space.name}`, label: `${space.label} (${kind})`, firstTime: true };
}

/**
 * A person you have no direct message with, as a place to send to.
 * @param person Who.
 * @returns The destination.
 */
function personDestination(person: ChatPerson): ChatDestination {
  return { id: `person:${person.email}`, label: `${person.name} (new direct message)`, firstTime: true };
}

/**
 * Drops repeats, keeping the first.
 * @param destinations The places.
 * @returns Each once.
 */
function dedupe(destinations: ChatDestination[]): ChatDestination[] {
  return destinations.filter((destination, index) => destinations.findIndex((other) => other.id === destination.id) === index);
}

/**
 * Says for each place whether RyanBot would be posting there for the first time.
 * @param deps The Chat client and the record of where RyanBot has posted.
 * @param destinations The places.
 * @returns The places with firstTime set.
 */
async function withFirstTime(deps: Pick<ChatHandoffDependencies, "chat" | "settings">, destinations: ChatDestination[]): Promise<ChatDestination[]> {
  return Promise.all(
    destinations.map(async (destination) => ({
      ...destination,
      firstTime: destination.id.startsWith("space:") ? await isFirstTime(deps, destination.id.slice("space:".length)) : true,
    })),
  );
}

/**
 * Whether RyanBot has never posted in a space: not recorded here, and none of its recent messages start with the
 * robot (so posts from QbDCode count too).
 * @param deps The Chat client and the record.
 * @param space e.g. "spaces/AAAA".
 * @returns True on a first post.
 */
async function isFirstTime(deps: Pick<ChatHandoffDependencies, "chat" | "settings">, space: string): Promise<boolean> {
  if (readPosted(deps.settings).includes(space)) {
    return false;
  }
  return !(await deps.chat.hasBotPosted(space).catch(() => false));
}

/**
 * The spaces RyanBot has posted in from here.
 * @param settings The settings table.
 * @returns Their names.
 */
function readPosted(settings: Pick<Store, "getSetting">): string[] {
  try {
    const saved = JSON.parse(settings.getSetting(CHAT_POSTED_KEY) ?? "[]") as unknown;
    return Array.isArray(saved) ? saved.filter((name): name is string => typeof name === "string") : [];
  } catch {
    return [];
  }
}

/**
 * Records that RyanBot has posted in a space, so it doesn't introduce itself there again.
 * @param settings The settings table.
 * @param space The space.
 */
function rememberPosted(settings: Pick<Store, "getSetting" | "setSetting">, space: string): void {
  const posted = readPosted(settings).filter((name) => name !== space);
  settings.setSetting(CHAT_POSTED_KEY, JSON.stringify([space, ...posted].slice(0, 500)));
}
