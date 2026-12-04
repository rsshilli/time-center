import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BOT_MARK } from "../../shared/chatMessage";

/**
 * QbDCode's Google Chat sign-in with send permission, relative to your home folder. QbDCode writes it
 * (scripts/google-chat-signin.js); Time Center only reads it, so both send as you with one sign-in.
 */
export const CHAT_LOGIN_FILE = ".qbdcode/google-chat-send.json";

/** The permission a sign-in needs before anything can be sent. */
export const CHAT_SEND_SCOPE = "https://www.googleapis.com/auth/chat.messages.create";

/** Every permission the popup uses: send, read spaces, members and messages, and open a new direct message. */
export const CHAT_SCOPES = [
  CHAT_SEND_SCOPE,
  "https://www.googleapis.com/auth/chat.messages.readonly",
  "https://www.googleapis.com/auth/chat.spaces.readonly",
  "https://www.googleapis.com/auth/chat.spaces.create",
  "https://www.googleapis.com/auth/chat.memberships.readonly",
];

/** How many of your most recently active spaces are offered as places to send to. */
export const MAX_SPACES = 60;

/** How many recent messages in a space are read to see whether RyanBot has posted there. */
export const HISTORY_MESSAGES = 200;

/** Refresh the access token this long before Google says it expires. */
const TOKEN_MARGIN_MS = 60_000;

/** How long the people found in your spaces are kept before they're read again. */
const PEOPLE_CACHE_MS = 10 * 60_000;

const CHAT_API = "https://chat.googleapis.com/v1";

/** The sign-in file's contents. */
export interface ChatLogin {
  client_id: string;
  client_secret: string;
  refresh_token: string;
  email: string;
  scope: string;
  /** Your Chat id, "users/<id>", as messages name their sender; "" when the file predates it. */
  user_id: string;
}

/** A space you're in: a room, a group chat or a direct message, named for people. */
export interface ChatSpace {
  /** Google's name for it, e.g. "spaces/AAAA". */
  name: string;
  kind: "room" | "group" | "dm";
  /** e.g. "Engineering" or "Jane Doe". */
  label: string;
}

/** Someone in your company's directory. */
export interface ChatPerson {
  email: string;
  name: string;
}

/** What the client reads and calls; injected for tests. */
export interface GoogleChatDependencies {
  /** The sign-in, or null when there's no file. */
  readLogin(): ChatLogin | null;
  fetch: typeof fetch;
  now(): number;
}

/** What the TODO's Chat popup needs from Google Chat. */
export interface ChatApi {
  unavailable(): string | null;
  listSpaces(): Promise<ChatSpace[]>;
  /** People in your spaces; with anyEmail, a full email is taken as it is even when nobody in your spaces has it. */
  findPeople(query: string, options?: { anyEmail: boolean }): Promise<ChatPerson[]>;
  directMessageWith(email: string): Promise<ChatSpace | null>;
  getSpace(name: string): Promise<ChatSpace | null>;
  hasBotPosted(space: string): Promise<boolean>;
  openDirectMessage(person: ChatPerson): Promise<ChatSpace>;
  send(space: string, text: string): Promise<string>;
}

/**
 * Talks to Google Chat as you, with QbDCode's sign-in. Every call goes straight to Google; nothing is kept but the
 * access token, in memory.
 */
export class GoogleChat implements ChatApi {
  private token: { value: string; expiresAt: number } | null = null;
  private people: { at: number; list: ChatPerson[] } | null = null;
  private spaces: { at: number; list: Promise<RawSpace[]> } | null = null;
  private memberLists = new Map<string, { at: number; list: Promise<ChatPerson[]> }>();

  /** @param deps The sign-in, fetch and the clock. */
  constructor(private readonly deps: GoogleChatDependencies) {}

  /**
   * Why nothing can be sent yet.
   * @returns The reason, or null when the sign-in has send permission.
   */
  unavailable(): string | null {
    const login = this.deps.readLogin();
    if (!login) {
      return "Sign in to Google Chat from QbDCode first";
    }
    const granted = login.scope.split(/\s+/);
    if (!CHAT_SCOPES.every((scope) => granted.includes(scope))) {
      return "QbDCode's Google Chat sign-in can't send yet";
    }
    return null;
  }

  /**
   * Your most recently active spaces, direct messages named for the other person.
   * @returns Up to MAX_SPACES spaces, the most recent first.
   */
  async listSpaces(): Promise<ChatSpace[]> {
    return Promise.all((await this.recentRawSpaces()).map((space) => this.describe(space)));
  }

  /**
   * Your most recently active spaces, as Google lists them.
   * @returns Up to MAX_SPACES, the most recent first.
   */
  private recentRawSpaces(): Promise<RawSpace[]> {
    if (!this.spaces || this.spaces.at + PEOPLE_CACHE_MS <= this.deps.now()) {
      const list = this.readRawSpaces();
      this.spaces = { at: this.deps.now(), list };
      // A failed read isn't kept, so the next popup tries again.
      list.catch(() => {
        if (this.spaces?.list === list) {
          this.spaces = null;
        }
      });
    }
    return this.spaces.list;
  }

  /**
   * Reads your spaces from Google, every page.
   * @returns Up to MAX_SPACES, the most recent first.
   */
  private async readRawSpaces(): Promise<RawSpace[]> {
    const raw: RawSpace[] = [];
    let pageToken = "";
    do {
      const query = new URLSearchParams({ pageSize: "1000", ...(pageToken ? { pageToken } : {}) });
      const page = (await this.get(`${CHAT_API}/spaces?${query}`)) as { spaces?: RawSpace[]; nextPageToken?: string };
      raw.push(...(page.spaces ?? []));
      pageToken = page.nextPageToken ?? "";
    } while (pageToken);
    return raw
      .filter((space) => space.spaceType === "SPACE" || space.spaceType === "GROUP_CHAT" || space.spaceType === "DIRECT_MESSAGE")
      .sort((a, b) => (Date.parse(b.lastActiveTime ?? "") || 0) - (Date.parse(a.lastActiveTime ?? "") || 0))
      .slice(0, MAX_SPACES);
  }

  /**
   * Looks people up among those in your recent spaces. A full email is taken as it is, so anyone in the company can be
   * reached by typing theirs.
   * @param query A name or email.
   * @returns The best matches, up to 5.
   */
  async findPeople(query: string, options: { anyEmail: boolean } = { anyEmail: false }): Promise<ChatPerson[]> {
    const wanted = query.trim().toLowerCase();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted)) {
      const known = (await this.knownPeople()).find((person) => person.email.toLowerCase() === wanted);
      if (known) {
        return [known];
      }
      return options.anyEmail ? [{ email: wanted, name: wanted }] : [];
    }
    const words = wanted.split(/\s+/).filter(Boolean);
    return (await this.knownPeople())
      .filter((person) => words.every((word) => person.name.toLowerCase().includes(word) || person.email.toLowerCase().includes(word)))
      .slice(0, 5);
  }

  /**
   * Everyone in your recent spaces. Google's directory search is off in QbDCode's Cloud project (403, QbDCode's
   * probe 2026-11-26), but each space's member list carries names and emails, so people are found there.
   * @returns Each person once, kept for PEOPLE_CACHE_MS.
   */
  private async knownPeople(): Promise<ChatPerson[]> {
    if (this.people && this.people.at + PEOPLE_CACHE_MS > this.deps.now()) {
      return this.people.list;
    }
    const spaces = await this.recentRawSpaces();
    const lists = await Promise.all(spaces.map((space) => this.members(space.name).catch(() => [])));
    const me = this.deps.readLogin()?.email.toLowerCase();
    const byEmail = new Map<string, ChatPerson>();
    for (const person of lists.flat()) {
      if (person.email.toLowerCase() !== me && !byEmail.has(person.email.toLowerCase())) {
        byEmail.set(person.email.toLowerCase(), person);
      }
    }
    this.people = { at: this.deps.now(), list: [...byEmail.values()] };
    return this.people.list;
  }

  /**
   * Your direct message with someone, if you've ever had one.
   * @param email Their email.
   * @returns The space, or null when there isn't one.
   */
  async directMessageWith(email: string): Promise<ChatSpace | null> {
    const response = await this.call(`${CHAT_API}/spaces:findDirectMessage?name=${encodeURIComponent(`users/${email}`)}`);
    if (response.status === 404) {
      return null;
    }
    return this.describe((await readJson(response)) as RawSpace);
  }

  /**
   * One of your spaces.
   * @param name e.g. "spaces/AAAA".
   * @returns The space, or null when you aren't in it.
   */
  async getSpace(name: string): Promise<ChatSpace | null> {
    if (!/^spaces\/[\w-]+$/.test(name)) {
      return null;
    }
    const response = await this.call(`${CHAT_API}/${name}`);
    if (response.status === 404 || response.status === 403) {
      return null;
    }
    return this.describe((await readJson(response)) as RawSpace);
  }

  /**
   * Whether RyanBot has posted in a space, from its recent messages: any that start with the robot.
   * @param space e.g. "spaces/AAAA".
   * @returns True when one of the last HISTORY_MESSAGES does.
   */
  async hasBotPosted(space: string): Promise<boolean> {
    const query = new URLSearchParams({ pageSize: String(HISTORY_MESSAGES), orderBy: "createTime desc" });
    const page = (await this.get(`${CHAT_API}/${space}/messages?${query}`)) as { messages?: { text?: string; sender?: { name?: string } }[] };
    const me = this.deps.readLogin()?.user_id ?? "";
    if (me === "") {
      // Without your id a teammate's 🤖 bot would look like RyanBot; the record Time Center keeps decides instead.
      return false;
    }
    return (page.messages ?? []).some((message) => (message.text ?? "").trimStart().startsWith(BOT_MARK) && message.sender?.name === me);
  }

  /**
   * Starts a direct message with someone you've never messaged.
   * @param person Who.
   * @returns The new space.
   */
  async openDirectMessage(person: ChatPerson): Promise<ChatSpace> {
    const created = (await this.post(`${CHAT_API}/spaces:setup`, {
      space: { spaceType: "DIRECT_MESSAGE" },
      memberships: [{ member: { name: `users/${person.email}`, type: "HUMAN" } }],
    })) as RawSpace;
    return { name: created.name, kind: "dm", label: person.name };
  }

  /**
   * Posts a message.
   * @param space e.g. "spaces/AAAA".
   * @param text The whole message.
   * @returns Google's name for the message: only a message that was really posted has one.
   */
  async send(space: string, text: string): Promise<string> {
    const message = (await this.post(`${CHAT_API}/${space}/messages`, { text })) as { name?: string };
    if (!message.name) {
      throw new Error("Google Chat didn't confirm the message was posted.");
    }
    return message.name;
  }

  /**
   * Reads a space's recent messages, each with who wrote it by name. Uses the read permission QbDCode's sign-in
   * already has (chat.messages.readonly).
   * @param space e.g. "spaces/AAAA".
   * @param since The earliest time to read from, in milliseconds.
   * @param limit The most messages read: the newest ones when there are more.
   * @returns The messages, oldest first.
   */
  async readMessages(space: string, since: number, limit: number): Promise<ChatMessage[]> {
    if (!/^spaces\/[\w-]+$/.test(space)) {
      throw new Error("That isn't a Google Chat space.");
    }
    const query = new URLSearchParams({
      pageSize: String(Math.min(Math.max(1, Math.floor(limit)), 1000)),
      orderBy: "createTime desc",
      filter: `createTime > "${new Date(since).toISOString()}"`,
    });
    const [page, names] = await Promise.all([
      this.get(`${CHAT_API}/${space}/messages?${query}`) as Promise<{ messages?: RawMessage[] }>,
      this.senderNames(space),
    ]);
    const me = this.deps.readLogin()?.user_id ?? "";
    return (page.messages ?? [])
      .map((message) => {
        const id = message.sender?.name ?? "";
        const name = id !== "" && id === me ? "Ryan (you)" : names.get(id) || message.sender?.displayName || "Someone";
        const files = (message.attachment ?? []).map((file) => file.contentName ?? "a file");
        const text = [message.text ?? "", ...files.map((file) => `[attached ${file}]`)].filter((part) => part.trim() !== "").join(" ");
        return { at: Date.parse(message.createTime ?? "") || 0, sender: name, text, thread: message.thread?.name ?? null };
      })
      .reverse();
  }

  /**
   * Who's who in a space: each member's Chat id ("users/123", as messages name their sender) and name.
   * @param space e.g. "spaces/AAAA".
   * @returns Names by id; empty when the member list can't be read.
   */
  private async senderNames(space: string): Promise<Map<string, string>> {
    try {
      const page = (await this.get(`${CHAT_API}/${space}/members?pageSize=1000`)) as {
        memberships?: { member?: { name?: string; displayName?: string; email?: string } }[];
      };
      return new Map(
        (page.memberships ?? []).flatMap((membership) => {
          const member = membership.member;
          return member?.name ? [[member.name, member.displayName || member.email || ""] as [string, string]] : [];
        }),
      );
    } catch {
      return new Map();
    }
  }

  /**
   * Names a space: a room by its name, a direct message or group chat by the people in it besides you.
   * @param space Google's description of it.
   * @returns The space, labelled.
   */
  private async describe(space: RawSpace): Promise<ChatSpace> {
    if (space.spaceType === "SPACE") {
      return { name: space.name, kind: "room", label: space.displayName || "Unnamed room" };
    }
    const kind = space.spaceType === "DIRECT_MESSAGE" ? "dm" : "group";
    if (space.displayName) {
      return { name: space.name, kind, label: space.displayName };
    }
    const me = this.deps.readLogin()?.email.toLowerCase();
    const names = (await this.members(space.name).catch(() => []))
      .filter((person) => person.email.toLowerCase() !== me)
      .map((person) => person.name);
    return { name: space.name, kind, label: names.length > 0 ? names.join(", ") : kind === "dm" ? "Direct message" : "Group chat" };
  }

  /**
   * The people in a space, from its member list (which carries each person's name and email).
   * @param space e.g. "spaces/AAAA".
   * @returns Them, you included.
   */
  private members(space: string): Promise<ChatPerson[]> {
    const kept = this.memberLists.get(space);
    if (kept && kept.at + PEOPLE_CACHE_MS > this.deps.now()) {
      return kept.list;
    }
    const list = this.readMembers(space);
    this.memberLists.set(space, { at: this.deps.now(), list });
    list.catch(() => {
      if (this.memberLists.get(space)?.list === list) {
        this.memberLists.delete(space);
      }
    });
    return list;
  }

  /**
   * Reads a space's member list from Google.
   * @param space e.g. "spaces/AAAA".
   * @returns The people in it.
   */
  private async readMembers(space: string): Promise<ChatPerson[]> {
    const page = (await this.get(`${CHAT_API}/${space}/members?pageSize=100`)) as {
      memberships?: { member?: { type?: string; displayName?: string; email?: string } }[];
    };
    return (page.memberships ?? []).flatMap((membership) => {
      const member = membership.member;
      return member?.type === "HUMAN" && member.email ? [{ email: member.email, name: member.displayName || member.email }] : [];
    });
  }

  /**
   * GETs a Google address and reads its JSON, failing on anything but 2xx.
   * @param url The address.
   * @returns The JSON.
   */
  private async get(url: string): Promise<unknown> {
    return readJson(await this.call(url));
  }

  /**
   * POSTs JSON to a Google address and reads its reply, failing on anything but 2xx.
   * @param url The address.
   * @param body What to send.
   * @returns The JSON.
   */
  private async post(url: string, body: object): Promise<unknown> {
    return readJson(await this.call(url, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
  }

  /**
   * Calls Google with your access token.
   * @param url The address.
   * @param init The request.
   * @returns Google's response, whatever its status.
   */
  private async call(url: string, init: RequestInit = {}): Promise<Response> {
    const send = async () =>
      this.deps.fetch(url, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${await this.accessToken()}` } });
    const response = await send();
    if (response.status !== 401) {
      return response;
    }
    // The token was revoked or QbDCode signed in again: refresh once and retry.
    this.token = null;
    return send();
  }

  /**
   * A current access token, refreshed from the sign-in when it's missing or about to expire.
   * @returns The token.
   */
  private async accessToken(): Promise<string> {
    if (this.token && this.token.expiresAt - TOKEN_MARGIN_MS > this.deps.now()) {
      return this.token.value;
    }
    const login = this.deps.readLogin();
    if (!login) {
      throw new Error("Sign in to Google Chat from QbDCode first.");
    }
    const response = await this.deps.fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: login.client_id,
        client_secret: login.client_secret,
        refresh_token: login.refresh_token,
        grant_type: "refresh_token",
      }).toString(),
    });
    const tokens = (await response.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error_description?: string; error?: string };
    if (!response.ok || !tokens.access_token) {
      throw new Error(`Google wouldn't refresh the Chat sign-in (${tokens.error_description ?? tokens.error ?? response.status}).`);
    }
    this.token = { value: tokens.access_token, expiresAt: this.deps.now() + (tokens.expires_in ?? 3600) * 1000 };
    return this.token.value;
  }
}

/**
 * Reads the sign-in QbDCode saved.
 * @param home Your home folder.
 * @returns The sign-in, or null when the file is missing or not a sign-in.
 */
export function readChatLogin(home: string): ChatLogin | null {
  try {
    const login = JSON.parse(readFileSync(join(home, CHAT_LOGIN_FILE), "utf8")) as Partial<ChatLogin>;
    if (!login.client_id || !login.client_secret || !login.refresh_token) {
      return null;
    }
    return {
      client_id: login.client_id,
      client_secret: login.client_secret,
      refresh_token: login.refresh_token,
      email: login.email ?? "",
      scope: login.scope ?? "",
      user_id: login.user_id ?? "",
    };
  } catch {
    return null;
  }
}

/**
 * Reads a Google reply's JSON, turning an error status into an error with Google's own message.
 * @param response The reply.
 * @returns The JSON.
 */
async function readJson(response: Response): Promise<unknown> {
  const body = (await response.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!response.ok) {
    throw new Error(`Google Chat said: ${body.error?.message ?? `HTTP ${response.status}`}`);
  }
  return body;
}

/** One Chat message, for RyanBot to read. */
export interface ChatMessage {
  /** When it was posted, in milliseconds. */
  at: number;
  /** Who wrote it, by name; "Ryan (you)" for yours. */
  sender: string;
  /** Its text, with attached files named. */
  text: string;
  /** The thread it's in, e.g. "spaces/AAAA/threads/BBBB", or null. */
  thread: string | null;
}

/** A message as Google describes it. */
interface RawMessage {
  createTime?: string;
  text?: string;
  sender?: { name?: string; displayName?: string };
  thread?: { name?: string };
  attachment?: { contentName?: string }[];
}

/** A space as Google describes it. */
interface RawSpace {
  name: string;
  spaceType?: string;
  displayName?: string;
  lastActiveTime?: string;
}
