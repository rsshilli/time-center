import type { DatabaseSync } from "node:sqlite";
import {
  type ApprovalKind,
  type ApprovalState,
  type AssistantApproval,
  type AssistantConversation,
  type AssistantModel,
  type AssistantTask,
  ASSISTANT_MODELS,
  DEFAULT_ASSISTANT_MODEL,
  type ChatNeedingYou,
  type NudgeState,
  type TaskSchedule,
} from "../../shared/assistant";

/** When a conversation's newest reply you can see arrived, as an SQL expression over `c`. */
const LAST_REPLY_AT = "SELECT MAX(m.at) FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'assistant' AND m.hidden = 0";

/** A conversation row with when its newest reply arrived, for the unread dot. */
const CONVERSATION_SELECT = `SELECT c.*, (${LAST_REPLY_AT}) AS last_reply_at FROM assistant_conversations c`;

/** How far back a side chat can still need Ryan in a check-in. */
const CHATS_NEEDING_YOU_DAYS = 7;

/** How to take back a change RyanBot made to your TODOs or scheduled tasks. */
export type UndoAction =
  | { kind: "delete-todo"; id: number }
  | { kind: "set-text"; id: number; markdown: string }
  | { kind: "set-done"; id: number; done: boolean }
  | { kind: "set-reminder"; id: number; at: number | null }
  | { kind: "delete-task"; id: number }
  | { kind: "restore-task"; task: { title: string; prompt: string; schedule: TaskSchedule }; paused: boolean };

/** A step as saved: what was done, and how to undo it when it can be. */
export interface StoredStep {
  label: string;
  undo: UndoAction | null;
  undone: boolean;
}

/** A message as saved, in the Messages API's shape. */
export interface StoredMessage {
  id: number;
  conversationId: number;
  role: "user" | "assistant";
  /** The Messages API content blocks. */
  content: ContentBlock[];
  at: number;
  steps: StoredStep[];
  error: string | null;
  scheduled: boolean;
  /** For a message you sent while a reply was being written: whether Claude has read it yet. */
  nudge?: NudgeState | null;
  /** The emoji the other side reacted with (Ryan on a reply, RyanBot on Ryan's message), or null. */
  reaction?: string | null;
  /** Whether the chat never shows it (the note telling RyanBot about a reaction). */
  hidden?: boolean;
}

/** One Messages API content block (text, tool_use or tool_result), kept as the API gave it. */
export type ContentBlock = { type: string } & Record<string, unknown>;

/** An approval as saved, with what Approve needs to carry it out. */
export interface StoredApproval extends Omit<AssistantApproval, "firstTime" | "canAlways" | "alwaysRules"> {
  conversationId: number;
  messageId: number;
  payload: Record<string, unknown>;
  /** Whether RyanBot has been told how it ended. */
  reported: boolean;
}

/**
 * RyanBot's tables (migration 23): conversations, their messages, approval cards, and recurring tasks.
 */
export class AssistantStore {
  /** @param db The open database. */
  constructor(private readonly db: DatabaseSync) {}

  /**
   * Starts a conversation. A chat starts in YOLO (Ryan switches it off where he doesn't want it); a recurring task's
   * conversation ignores its own switch and follows the chat that set the task up (see yoloFor).
   * @param title Its title.
   * @param now When.
   * @param taskId The recurring task it belongs to, or null.
   * @returns Its id.
   */
  createConversation(title: string, now: number, taskId: number | null = null): number {
    const at = iso(now);
    const result = this.db
      .prepare("INSERT INTO assistant_conversations (title, created_at, updated_at, task_id, yolo) VALUES (?, ?, ?, ?, ?)")
      .run(title, at, at, taskId, taskId === null ? 1 : 0);
    return Number(result.lastInsertRowid);
  }

  /**
   * The conversations: the main chat first, then every pinned one, then the rest, each group most recently used
   * first.
   * @param limit How many unpinned ones (the main chat and pinned ones are always all there).
   * @returns Them.
   */
  listConversations(limit: number): AssistantConversation[] {
    const main = this.db.prepare(`${CONVERSATION_SELECT} WHERE c.main = 1`).all() as Record<string, unknown>[];
    const pinned = this.db
      .prepare(`${CONVERSATION_SELECT} WHERE c.main = 0 AND c.pinned = 1 ORDER BY c.updated_at DESC, c.id DESC`)
      .all() as Record<string, unknown>[];
    const rest = this.db
      .prepare(`${CONVERSATION_SELECT} WHERE c.main = 0 AND c.pinned = 0 ORDER BY c.updated_at DESC, c.id DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];
    return [...main, ...pinned, ...rest].map(toConversation);
  }

  /**
   * The main chat, started the first time it's asked for. Named by hand ("Main") so Haiku never renames it.
   * @param now When, for a new one.
   * @returns Its id.
   */
  mainConversation(now: number): number {
    const row = this.db.prepare("SELECT id FROM assistant_conversations WHERE main = 1").get() as { id: number } | undefined;
    if (row) {
      return Number(row.id);
    }
    const at = iso(now);
    const result = this.db
      .prepare(
        "INSERT INTO assistant_conversations (title, created_at, updated_at, task_id, yolo, main, seen_at, title_source) VALUES ('Main', ?, ?, NULL, 0, 1, ?, 'you')",
      )
      .run(at, at, at);
    return Number(result.lastInsertRowid);
  }

  /**
   * Notes that Ryan has looked at a chat, so its replies so far count as read.
   * @param id The conversation.
   * @param now When.
   */
  markSeen(id: number, now: number): void {
    this.db.prepare("UPDATE assistant_conversations SET seen_at = ? WHERE id = ?").run(iso(now), id);
  }

  /**
   * When Ryan last looked at a chat.
   * @param id The conversation.
   * @returns The time, or null when he never has.
   */
  seenAt(id: number): number | null {
    const row = this.db.prepare("SELECT seen_at FROM assistant_conversations WHERE id = ?").get(id) as { seen_at: string | null } | undefined;
    return row?.seen_at ? Date.parse(row.seen_at) : null;
  }

  /**
   * The side chats (not the main one) that need Ryan: a card waiting for his OK, or a reply he hasn't looked at.
   * Chats untouched for a week are left out, so an old unread one doesn't come up in every check-in.
   * @param now The current time.
   * @returns Them, most recently used first.
   */
  chatsNeedingYou(now: number): ChatNeedingYou[] {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.title, c.seen_at, c.task_id, (${LAST_REPLY_AT}) AS last_reply_at,
           (SELECT COUNT(*) FROM assistant_approvals a WHERE a.conversation_id = c.id AND a.state = 'waiting') AS waiting
         FROM assistant_conversations c
         WHERE c.main = 0 AND c.updated_at >= ?
         ORDER BY c.updated_at DESC, c.id DESC`,
      )
      .all(iso(now - CHATS_NEEDING_YOU_DAYS * 24 * 3_600_000)) as Record<string, unknown>[];
    // A scheduled task's answer is already posted in the main chat as a note, so its chat counts only for its cards.
    return rows
      .map((row) => ({ id: Number(row.id), title: String(row.title), waiting: Number(row.waiting), unread: row.task_id === null && isUnread(row) }))
      .filter((chat) => chat.waiting > 0 || chat.unread);
  }

  /**
   * Deletes a conversation's messages from one onwards, with the cards they raised: a check-in that found nothing
   * new leaves nothing behind.
   * @param conversationId The conversation.
   * @param fromId The first message to delete.
   */
  deleteMessagesFrom(conversationId: number, fromId: number): void {
    this.db.prepare("DELETE FROM assistant_approvals WHERE conversation_id = ? AND message_id >= ?").run(conversationId, fromId);
    this.db.prepare("DELETE FROM assistant_messages WHERE conversation_id = ? AND id >= ?").run(conversationId, fromId);
  }

  /**
   * Deletes one message and its approval cards (a message held during a check-in, sent again once it's over). Its
   * attachment files stay, since the message sent again uses them.
   * @param id The message.
   */
  deleteMessage(id: number): void {
    this.db.prepare("DELETE FROM assistant_approvals WHERE message_id = ?").run(id);
    this.db.prepare("DELETE FROM assistant_messages WHERE id = ?").run(id);
  }

  /**
   * Pins a chat to the top of the list, or unpins it.
   * @param id The conversation.
   * @param pinned Whether it stays at the top.
   */
  setPinned(id: number, pinned: boolean): void {
    this.db.prepare("UPDATE assistant_conversations SET pinned = ? WHERE id = ?").run(pinned ? 1 : 0, id);
  }

  /**
   * One conversation.
   * @param id The conversation.
   * @returns It, or null.
   */
  getConversation(id: number): AssistantConversation | null {
    const row = this.db.prepare(`${CONVERSATION_SELECT} WHERE c.id = ?`).get(id) as Record<string, unknown> | undefined;
    return row ? toConversation(row) : null;
  }

  /**
   * The Claude Code session a conversation carries on.
   * @param id The conversation.
   * @returns The session id, or null for a new one.
   */
  getSessionId(id: number): string | null {
    const row = this.db.prepare("SELECT session_id FROM assistant_conversations WHERE id = ?").get(id) as { session_id: string | null } | undefined;
    return row?.session_id ?? null;
  }

  /**
   * Records (or, with null, forgets) the Claude Code session a conversation carries on.
   * @param id The conversation.
   * @param sessionId The session.
   */
  setSessionId(id: number, sessionId: string | null): void {
    this.db.prepare("UPDATE assistant_conversations SET session_id = ? WHERE id = ?").run(sessionId, id);
  }

  /**
   * Switches YOLO on or off for a chat.
   * @param id The conversation.
   * @param yolo Whether RyanBot runs without asking (except for what others would see).
   */
  setYolo(id: number, yolo: boolean): void {
    this.db.prepare("UPDATE assistant_conversations SET yolo = ? WHERE id = ?").run(yolo ? 1 : 0, id);
  }

  /**
   * Whether a reply in this conversation runs in YOLO. A recurring task's conversation follows the chat that set
   * the task up, so switching YOLO off there stops its runs too; a task with no such chat left stays careful.
   * @param id The conversation the reply is in.
   * @returns Whether YOLO is on.
   */
  yoloFor(id: number): boolean {
    const row = this.db
      .prepare(
        `SELECT c.yolo AS own, c.task_id AS task_id, origin.yolo AS origin
           FROM assistant_conversations c
           LEFT JOIN assistant_tasks t ON t.id = c.task_id
           LEFT JOIN assistant_conversations origin ON origin.id = t.origin_conversation_id
          WHERE c.id = ?`,
      )
      .get(id) as { own: number; task_id: number | null; origin: number | null } | undefined;
    if (!row) {
      return false;
    }
    return row.task_id === null ? row.own === 1 : row.origin === 1;
  }

  /**
   * Renames a chat by hand. Haiku never renames it after this.
   * @param id The conversation.
   * @param title The new name.
   */
  renameConversation(id: number, title: string): void {
    this.db.prepare("UPDATE assistant_conversations SET title = ?, title_source = 'you' WHERE id = ?").run(title, id);
  }

  /**
   * Puts Haiku's short name on a chat, unless it has been named since (by hand, or by Haiku already).
   * @param id The conversation.
   * @param title Haiku's name.
   * @returns Whether the name changed.
   */
  setHaikuTitle(id: number, title: string): boolean {
    const changed = this.db
      .prepare("UPDATE assistant_conversations SET title = ?, title_source = 'haiku' WHERE id = ? AND title_source = 'first'")
      .run(title, id);
    return Number(changed.changes) > 0;
  }

  /**
   * Marks a chat Haiku gave no usable name for, so it keeps its first line and isn't sent again at every start-up.
   * @param id The conversation.
   */
  markNamingTried(id: number): void {
    this.db.prepare("UPDATE assistant_conversations SET title_source = 'tried' WHERE id = ? AND title_source = 'first'").run(id);
  }

  /**
   * The chats still named after their first message, with that message's text, for Haiku to name. Scheduled tasks'
   * chats keep their task's name, and chats whose first message has no text (only files) are left as they are.
   * @returns The chats, newest first.
   */
  chatsToName(): { id: number; text: string }[] {
    const rows = this.db
      .prepare(
        `SELECT c.id,
           (SELECT m.content FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first
         FROM assistant_conversations c WHERE c.task_id IS NULL AND c.title_source = 'first' ORDER BY c.updated_at DESC, c.id DESC`,
      )
      .all() as { id: number; first: string | null }[];
    return rows.map((row) => ({ id: row.id, text: firstText(row.first) })).filter((row) => row.text.trim() !== "");
  }

  /**
   * Picks the Claude model a chat runs on.
   * @param id The conversation.
   * @param model The model.
   */
  setModel(id: number, model: AssistantModel): void {
    this.db.prepare("UPDATE assistant_conversations SET model = ? WHERE id = ?").run(model, id);
  }

  /**
   * The model a reply in this conversation runs on. A recurring task's conversation follows the chat that set the
   * task up; one with no such chat left, or a value this version doesn't know, gets the default.
   * @param id The conversation the reply is in.
   * @returns The model.
   */
  modelFor(id: number): AssistantModel {
    const row = this.db
      .prepare(
        `SELECT c.model AS own, c.task_id AS task_id, origin.model AS origin
           FROM assistant_conversations c
           LEFT JOIN assistant_tasks t ON t.id = c.task_id
           LEFT JOIN assistant_conversations origin ON origin.id = t.origin_conversation_id
          WHERE c.id = ?`,
      )
      .get(id) as { own: string; task_id: number | null; origin: string | null } | undefined;
    return modelOrDefault(row ? (row.task_id === null ? row.own : row.origin) : null);
  }

  /**
   * Records which chat set up a recurring task, so its runs follow that chat's YOLO switch.
   * @param taskId The task.
   * @param conversationId The chat.
   */
  setTaskOrigin(taskId: number, conversationId: number): void {
    this.db.prepare("UPDATE assistant_tasks SET origin_conversation_id = ? WHERE id = ?").run(conversationId, taskId);
  }

  /**
   * Deletes a conversation with its messages and approvals. A recurring task writing into it starts a new one.
   * @param id The conversation.
   */
  deleteConversation(id: number): void {
    this.db.prepare("DELETE FROM assistant_messages WHERE conversation_id = ?").run(id);
    this.db.prepare("DELETE FROM assistant_approvals WHERE conversation_id = ?").run(id);
    this.db.prepare("UPDATE assistant_tasks SET conversation_id = NULL WHERE conversation_id = ?").run(id);
    // Chat ids are reused after the newest is deleted, so a task must not follow a later chat's YOLO switch.
    this.db.prepare("UPDATE assistant_tasks SET origin_conversation_id = NULL WHERE origin_conversation_id = ?").run(id);
    this.db.prepare("DELETE FROM assistant_conversations WHERE id = ?").run(id);
  }

  /**
   * Adds a message and moves its conversation to the top of the list.
   * @param conversationId The conversation.
   * @param role Who said it.
   * @param content Its Messages API content blocks.
   * @param now When.
   * @param extra What it did, why it failed, and whether a recurring task sent it.
   * @returns Its id.
   */
  addMessage(
    conversationId: number,
    role: "user" | "assistant",
    content: ContentBlock[],
    now: number,
    extra: { steps?: StoredStep[]; error?: string | null; scheduled?: boolean; nudge?: NudgeState | null; hidden?: boolean } = {},
  ): number {
    const result = this.db
      .prepare(
        "INSERT INTO assistant_messages (conversation_id, role, content, at, steps, error, scheduled, nudge, hidden) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
      )
      .run(
        conversationId,
        role,
        JSON.stringify(content),
        iso(now),
        JSON.stringify(extra.steps ?? []),
        extra.error ?? null,
        extra.scheduled ? 1 : 0,
        extra.nudge ?? null,
        extra.hidden ? 1 : 0,
      );
    this.db.prepare("UPDATE assistant_conversations SET updated_at = ? WHERE id = ?").run(iso(now), conversationId);
    return Number(result.lastInsertRowid);
  }

  /**
   * Marks nudges as read by Claude.
   * @param ids The messages.
   */
  markNudgesRead(ids: readonly number[]): void {
    const update = this.db.prepare("UPDATE assistant_messages SET nudge = 'read' WHERE id = ? AND nudge IS NOT NULL");
    for (const id of ids) {
      update.run(id);
    }
  }

  /**
   * Sets or clears the emoji reaction on a message.
   * @param id The message.
   * @param emoji The emoji, or null to take it off.
   */
  setReaction(id: number, emoji: string | null): void {
    this.db.prepare("UPDATE assistant_messages SET reaction = ? WHERE id = ?").run(emoji, id);
  }

  /**
   * A conversation's messages, oldest first.
   * @param conversationId The conversation.
   * @returns Them.
   */
  listMessages(conversationId: number): StoredMessage[] {
    const rows = this.db
      .prepare("SELECT * FROM assistant_messages WHERE conversation_id = ? ORDER BY id")
      .all(conversationId) as Record<string, unknown>[];
    return rows.map(toMessage);
  }

  /**
   * One message.
   * @param id The message.
   * @returns It, or null.
   */
  getMessage(id: number): StoredMessage | null {
    const row = this.db.prepare("SELECT * FROM assistant_messages WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? toMessage(row) : null;
  }

  /**
   * Replaces what a message records it did (to mark a step undone).
   * @param id The message.
   * @param steps The steps.
   */
  setSteps(id: number, steps: StoredStep[]): void {
    this.db.prepare("UPDATE assistant_messages SET steps = ? WHERE id = ?").run(JSON.stringify(steps), id);
  }

  /**
   * Adds an approval card.
   * @param conversationId The conversation.
   * @param messageId The message holding the tool call that asked for it.
   * @param approval What it would do.
   * @returns Its id.
   */
  addApproval(
    conversationId: number,
    messageId: number,
    approval: { kind: ApprovalKind; title: string; text: string | null; payload: Record<string, unknown> },
  ): number {
    const result = this.db
      .prepare("INSERT INTO assistant_approvals (conversation_id, message_id, kind, title, text, payload) VALUES (?, ?, ?, ?, ?, ?)")
      .run(conversationId, messageId, approval.kind, approval.title, approval.text, JSON.stringify(approval.payload));
    return Number(result.lastInsertRowid);
  }

  /**
   * One approval card.
   * @param id The card.
   * @returns It, or null.
   */
  getApproval(id: number): StoredApproval | null {
    const row = this.db.prepare("SELECT * FROM assistant_approvals WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? toApproval(row) : null;
  }

  /**
   * A conversation's approval cards, oldest first.
   * @param conversationId The conversation.
   * @returns Them.
   */
  listApprovals(conversationId: number): StoredApproval[] {
    const rows = this.db
      .prepare("SELECT * FROM assistant_approvals WHERE conversation_id = ? ORDER BY id")
      .all(conversationId) as Record<string, unknown>[];
    return rows.map(toApproval);
  }

  /**
   * Records how an approval card ended. Only a waiting card changes, so a double click can't do it twice.
   * @param id The card.
   * @param state How it ended.
   * @param result What happened.
   * @param url A link to what was made.
   * @param text The message as approved, when it had one.
   * @returns Whether the card was waiting (and so changed).
   */
  settleApproval(id: number, state: "done" | "declined" | "failed",result: string | null, url: string | null, text?: string | null): boolean {
    const changed = this.db
      .prepare(
        "UPDATE assistant_approvals SET state = ?, result = ?, url = ?, text = COALESCE(?, text) WHERE id = ? AND state IN ('waiting', 'sending')",
      )
      .run(state, result, url, text ?? null, id);
    return Number(changed.changes) > 0;
  }

  /**
   * Claims a waiting card for carrying out, so a second Approve while the first is sending does nothing.
   * @param id The card.
   * @returns Whether this call claimed it.
   */
  claimApproval(id: number): boolean {
    const changed = this.db.prepare("UPDATE assistant_approvals SET state = 'sending' WHERE id = ? AND state = 'waiting'").run(id);
    return Number(changed.changes) > 0;
  }

  /**
   * Re-makes the names of chats that were cut short (they end in "…") from their first message, at start-up, so
   * chats named under an older, shorter limit get the longer names too. Scheduled tasks' chats keep their names.
   * @param titleFor Turns the first message's text into a name (titleFrom).
   * @returns How many names changed.
   */
  lengthenTitles(titleFor: (text: string) => string): number {
    const rows = this.db
      .prepare(
        `SELECT c.id, c.title,
           (SELECT m.content FROM assistant_messages m WHERE m.conversation_id = c.id AND m.role = 'user' ORDER BY m.id LIMIT 1) AS first
         FROM assistant_conversations c WHERE c.task_id IS NULL AND c.title_source IN ('first', 'tried') AND c.title LIKE '%…'`,
      )
      .all() as { id: number; title: string; first: string | null }[];
    const rename = this.db.prepare("UPDATE assistant_conversations SET title = ? WHERE id = ?");
    let changed = 0;
    for (const row of rows) {
      const text = firstText(row.first);
      const title = text === "" ? row.title : titleFor(text);
      if (title.length > row.title.length) {
        rename.run(title, row.id);
        changed += 1;
      }
    }
    return changed;
  }

  /**
   * Fails cards the app quit (or crashed) while carrying out, at start-up: whether they went is unknown, so
   * they're never offered for approval again.
   */
  failStuckApprovals(): void {
    this.db
      .prepare("UPDATE assistant_approvals SET state = 'failed', result = ? WHERE state = 'sending'")
      .run("Time Center closed while this was being done. Check whether it went through before asking again.");
    // A permission card belongs to a Claude Code run that ended with the app, so it can't be answered any more.
    this.db
      .prepare("UPDATE assistant_approvals SET state = 'failed', result = ?, reported = 1 WHERE state = 'waiting' AND kind = 'permission'")
      .run("Time Center closed before you answered, so it wasn't done.");
  }

  /**
   * Cards that ended since RyanBot was last told, so its next reply knows.
   * @param conversationId The conversation.
   * @returns Them.
   */
  unreportedApprovals(conversationId: number): StoredApproval[] {
    return this.listApprovals(conversationId).filter(
      (approval) => !approval.reported && approval.state !== "waiting" && approval.state !== "sending",
    );
  }

  /**
   * Marks cards as told to RyanBot.
   * @param ids The cards.
   */
  markReported(ids: readonly number[]): void {
    const statement = this.db.prepare("UPDATE assistant_approvals SET reported = 1 WHERE id = ?");
    for (const id of ids) {
      statement.run(id);
    }
  }

  /**
   * Adds a recurring task.
   * @param task Its title, what to ask, and when.
   * @param nextRunAt When it first runs.
   * @param now When it was made.
   * @returns Its id.
   */
  addTask(task: { title: string; prompt: string; schedule: TaskSchedule }, nextRunAt: number | null, now: number): number {
    const result = this.db
      .prepare("INSERT INTO assistant_tasks (title, prompt, schedule, next_run_at, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(task.title, task.prompt, JSON.stringify(task.schedule), nextRunAt === null ? null : iso(nextRunAt), iso(now));
    return Number(result.lastInsertRowid);
  }

  /**
   * Every recurring task, soonest first; finished one-offs last.
   * @returns Them.
   */
  listTasks(): AssistantTask[] {
    const rows = this.db
      .prepare("SELECT * FROM assistant_tasks ORDER BY next_run_at IS NULL, next_run_at, id")
      .all() as Record<string, unknown>[];
    return rows.map(toTask);
  }

  /**
   * One recurring task.
   * @param id The task.
   * @returns It, or null.
   */
  getTask(id: number): AssistantTask | null {
    const row = this.db.prepare("SELECT * FROM assistant_tasks WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return row ? toTask(row) : null;
  }

  /**
   * Tasks due to run: not paused, with a next run at or before now.
   * @param now The current time.
   * @returns Them, soonest first.
   */
  dueTasks(now: number): AssistantTask[] {
    const rows = this.db
      .prepare("SELECT * FROM assistant_tasks WHERE paused = 0 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at")
      .all(iso(now)) as Record<string, unknown>[];
    return rows.map(toTask);
  }

  /**
   * Records a run: when it ran, when it runs next, and where its answers go.
   * @param id The task.
   * @param ranAt When it ran.
   * @param nextRunAt When it runs next, or null when it won't again.
   * @param conversationId Its conversation.
   */
  recordRun(id: number, ranAt: number, nextRunAt: number | null, conversationId: number): void {
    this.db
      .prepare("UPDATE assistant_tasks SET last_run_at = ?, next_run_at = ?, conversation_id = ? WHERE id = ?")
      .run(iso(ranAt), nextRunAt === null ? null : iso(nextRunAt), conversationId, id);
  }

  /**
   * Pauses or resumes a task; resuming sets its next run afresh.
   * @param id The task.
   * @param paused Whether it's paused.
   * @param nextRunAt Its next run, when resuming.
   */
  setPaused(id: number, paused: boolean, nextRunAt: number | null): void {
    this.db
      .prepare("UPDATE assistant_tasks SET paused = ?, next_run_at = ? WHERE id = ?")
      .run(paused ? 1 : 0, nextRunAt === null ? null : iso(nextRunAt), id);
  }

  /**
   * Deletes a task. Its conversation stays.
   * @param id The task.
   */
  deleteTask(id: number): void {
    this.db.prepare("DELETE FROM assistant_tasks WHERE id = ?").run(id);
    this.db.prepare("UPDATE assistant_conversations SET task_id = NULL WHERE task_id = ?").run(id);
  }
}

/**
 * @param row A conversation row.
 * @returns The conversation.
 */
function toConversation(row: Record<string, unknown>): AssistantConversation {
  return {
    id: Number(row.id),
    title: String(row.title),
    createdAt: Date.parse(String(row.created_at)),
    updatedAt: Date.parse(String(row.updated_at)),
    taskId: row.task_id === null ? null : Number(row.task_id),
    yolo: Number(row.yolo) === 1,
    pinned: Number(row.pinned) === 1,
    model: modelOrDefault(row.model),
    main: Number(row.main) === 1,
    unread: isUnread(row),
  };
}

/**
 * Whether a conversation has a reply newer than when Ryan last looked at it.
 * @param row A row with last_reply_at and seen_at.
 * @returns Whether it's unread.
 */
function isUnread(row: Record<string, unknown>): boolean {
  if (typeof row.last_reply_at !== "string") {
    return false;
  }
  return typeof row.seen_at !== "string" || Date.parse(row.last_reply_at) > Date.parse(row.seen_at);
}

/**
 * A stored model, or the default when it is missing or one this version doesn't know.
 * @param value The stored value.
 * @returns The model.
 */
function modelOrDefault(value: unknown): AssistantModel {
  return (ASSISTANT_MODELS as readonly unknown[]).includes(value) ? (value as AssistantModel) : DEFAULT_ASSISTANT_MODEL;
}

/**
 * The text you typed in a saved message (its first text block).
 * @param content The message's saved content blocks, or null when the chat has no message from you.
 * @returns The text, or "" when there is none or the content can't be read.
 */
function firstText(content: string | null): string {
  if (content === null) {
    return "";
  }
  try {
    const blocks = JSON.parse(content) as ContentBlock[];
    const text = blocks.find((block) => block.type === "text" && typeof block.text === "string");
    return text ? String(text.text) : "";
  } catch {
    return "";
  }
}

/**
 * @param row A message row.
 * @returns The message.
 */
function toMessage(row: Record<string, unknown>): StoredMessage {
  return {
    id: Number(row.id),
    conversationId: Number(row.conversation_id),
    role: row.role === "assistant" ? "assistant" : "user",
    content: JSON.parse(String(row.content)) as ContentBlock[],
    at: Date.parse(String(row.at)),
    steps: JSON.parse(String(row.steps)) as StoredStep[],
    error: row.error === null ? null : String(row.error),
    scheduled: Number(row.scheduled) === 1,
    nudge: row.nudge === "waiting" || row.nudge === "read" ? row.nudge : null,
    reaction: typeof row.reaction === "string" ? row.reaction : null,
    hidden: Number(row.hidden) === 1,
  };
}

/**
 * @param row An approval row.
 * @returns The approval.
 */
function toApproval(row: Record<string, unknown>): StoredApproval {
  return {
    id: Number(row.id),
    conversationId: Number(row.conversation_id),
    messageId: Number(row.message_id),
    kind: String(row.kind) as ApprovalKind,
    title: String(row.title),
    text: row.text === null ? null : String(row.text),
    payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
    state: String(row.state) as ApprovalState,
    result: row.result === null ? null : String(row.result),
    url: row.url === null ? null : String(row.url),
    reported: Number(row.reported) === 1,
  };
}

/**
 * @param row A task row.
 * @returns The task.
 */
function toTask(row: Record<string, unknown>): AssistantTask {
  return {
    id: Number(row.id),
    title: String(row.title),
    prompt: String(row.prompt),
    schedule: JSON.parse(String(row.schedule)) as TaskSchedule,
    nextRunAt: row.next_run_at === null ? null : Date.parse(String(row.next_run_at)),
    lastRunAt: row.last_run_at === null ? null : Date.parse(String(row.last_run_at)),
    conversationId: row.conversation_id === null ? null : Number(row.conversation_id),
    paused: Number(row.paused) === 1,
  };
}

/**
 * @param at A moment.
 * @returns It as an ISO string.
 */
function iso(at: number): string {
  return new Date(at).toISOString();
}
