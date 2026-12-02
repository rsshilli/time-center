import {
  type AssistantApproval,
  type AssistantConversation,
  type AssistantThread,
  type AssistantTurn,
  CONVERSATIONS_SHOWN,
  MAX_ASSISTANT_MESSAGE_CHARS,
  nextRunTime,
  titleFrom,
} from "../../shared/assistant";
import type { HaikuClient } from "../calendar/BedrockHaiku";
import type { AssistantStore, ContentBlock, StoredApproval, StoredMessage } from "./AssistantStore";
import { runTool, TOOLS, type ToolDeps } from "./assistantTools";

/** Tool rounds one reply may take before RyanBot is stopped, so a confused loop can't run up the bill. */
export const MAX_ROUNDS = 12;

/** The longest reply Opus may write in one round. */
const MAX_REPLY_TOKENS = 4_000;

/** The history sent with a request, at most, in characters of JSON (~100k tokens). */
export const MAX_HISTORY_CHARS = 400_000;

/** Starts the note telling RyanBot how its approval cards ended; the chat doesn't show it. */
export const APPROVAL_NOTE_TAG = "<approval_updates>";

/** What RyanBot needs, injected for tests. */
export interface RyanBotDeps {
  store: AssistantStore;
  /** Opus on Bedrock. */
  model: Pick<HaikuClient, "invoke">;
  tools: ToolDeps;
  /** Carries out an approved card; returns what happened and a link. */
  carryOut(approval: StoredApproval, text: string | null): Promise<{ result: string; url: string | null }>;
  /** Called whenever a conversation changes, so the window can redraw it. */
  onChange(conversationId: number): void;
  /** The assistant's name, from Settings. */
  name(): string;
  now(): number;
}

/** A message being answered: its conversation, and the reply once it's finished. */
export interface Sent {
  conversationId: number;
  /** RyanBot's final words, or the error, and how many of its cards wait for your OK; never rejects. */
  done: Promise<{ text: string; error: string | null; waiting: number }>;
}

/**
 * RyanBot, the assistant tab: answers with Opus, using Time Center's tools to look things up and change your
 * TODOs, and turning anything other people would see into an approval card.
 */
export class RyanBot {
  /** Conversations with a reply being written. */
  private readonly busy = new Set<number>();
  /** How to stop each reply being written. */
  private readonly stops = new Map<number, AbortController>();

  /** @param deps The store, Opus, the tools and what Approve does. */
  constructor(private readonly deps: RyanBotDeps) {}

  /**
   * Sends a message and starts the reply, which carries on in the background.
   * @param conversationId The conversation, or null to start one.
   * @param text What you said.
   * @param options scheduled when a recurring task sent it; taskId to link a new conversation to its task.
   * @returns The conversation, and the reply when it's done.
   */
  send(conversationId: number | null, text: unknown, options: { scheduled?: boolean; taskId?: number } = {}): Sent {
    if (typeof text !== "string" || text.trim() === "" || text.length > MAX_ASSISTANT_MESSAGE_CHARS) {
      throw new Error(`Write a message, in up to ${MAX_ASSISTANT_MESSAGE_CHARS.toLocaleString()} characters.`);
    }
    const { store } = this.deps;
    if (conversationId !== null && !store.getConversation(conversationId)) {
      throw new Error("That conversation has been deleted.");
    }
    if (conversationId !== null && this.busy.has(conversationId)) {
      throw new Error(`${this.deps.name()} is still answering in this chat.`);
    }
    const id = conversationId ?? store.createConversation(titleFrom(text), this.deps.now(), options.taskId ?? null);
    this.busy.add(id);
    let firstId: number;
    try {
      const content: ContentBlock[] = [];
      const settled = store.unreportedApprovals(id);
      if (settled.length > 0) {
        content.push({ type: "text", text: approvalNote(settled) });
        store.markReported(settled.map((approval) => approval.id));
      }
      content.push({ type: "text", text: text.trim() });
      firstId = store.addMessage(id, "user", content, this.deps.now(), { scheduled: options.scheduled === true });
    } catch (error) {
      this.busy.delete(id);
      throw error;
    }
    this.deps.onChange(id);
    const stop = new AbortController();
    this.stops.set(id, stop);
    // A scheduled run sees only itself: re-sending every earlier day's run would grow without end.
    const done = this.answer(id, options.scheduled ? firstId : null, stop.signal).finally(() => {
      this.busy.delete(id);
      this.stops.delete(id);
      this.deps.onChange(id);
    });
    return { conversationId: id, done };
  }

  /**
   * Stops the reply being written in a conversation: the request in flight is cancelled and no more tools run.
   * @param conversationId The conversation.
   */
  stop(conversationId: number): void {
    this.stops.get(conversationId)?.abort();
  }

  /**
   * The conversations, most recent first.
   * @returns Them.
   */
  list(): AssistantConversation[] {
    return this.deps.store.listConversations(CONVERSATIONS_SHOWN);
  }

  /**
   * A conversation as the chat shows it.
   * @param conversationId The conversation.
   * @returns It, or null when it's gone.
   */
  thread(conversationId: number): AssistantThread | null {
    const conversation = this.deps.store.getConversation(conversationId);
    if (!conversation) {
      return null;
    }
    const turns = toTurns(this.deps.store.listMessages(conversationId), this.deps.store.listApprovals(conversationId));
    return { conversation, turns, busy: this.busy.has(conversationId) };
  }

  /**
   * Deletes a conversation, unless a reply is being written in it.
   * @param conversationId The conversation.
   */
  delete(conversationId: number): void {
    if (this.busy.has(conversationId)) {
      throw new Error(`Wait for ${this.deps.name()} to finish answering before deleting this chat.`);
    }
    if (this.deps.store.listApprovals(conversationId).some((approval) => approval.state === "sending")) {
      throw new Error("Wait for the card being carried out to finish before deleting this chat.");
    }
    this.deps.store.deleteConversation(conversationId);
  }

  /**
   * Takes back a change RyanBot made.
   * @param messageId The message holding the step.
   * @param index The step's place in it.
   */
  undo(messageId: number, index: number): void {
    const { store, tools } = this.deps;
    const message = store.getMessage(messageId);
    const step = message?.steps[index];
    if (!message || !step?.undo) {
      throw new Error("That can't be undone.");
    }
    if (step.undone) {
      return;
    }
    const undo = step.undo;
    if (undo.kind === "delete-todo") {
      tools.todos.deleteTodo(undo.id);
    } else if (undo.kind === "set-text") {
      requireTodo(tools, undo.id);
      tools.todos.updateTodo(undo.id, undo.markdown);
    } else if (undo.kind === "set-done") {
      requireTodo(tools, undo.id);
      tools.todos.setDone(undo.id, undo.done, this.deps.now());
    } else if (undo.kind === "set-reminder") {
      requireTodo(tools, undo.id);
      tools.todos.setReminder(undo.id, undo.at !== null && undo.at > this.deps.now() ? undo.at : null);
    } else if (undo.kind === "delete-task") {
      tools.tasks.deleteTask(undo.id);
    } else {
      const now = this.deps.now();
      tools.tasks.addTask(undo.task, undo.paused ? null : nextRunTime(undo.task.schedule, now), now);
    }
    store.setSteps(messageId, message.steps.map((each, at) => (at === index ? { ...each, undone: true } : each)));
    this.deps.onChange(message.conversationId);
  }

  /**
   * Carries out an approval card. A card can be carried out once: a second press does nothing.
   * @param approvalId The card.
   * @param text The message as you edited it, for a Chat card.
   */
  async approve(approvalId: number, text: unknown): Promise<void> {
    const { store } = this.deps;
    const approval = store.getApproval(approvalId);
    if (!approval) {
      throw new Error("That card is gone.");
    }
    const edited = approval.text === null ? null : typeof text === "string" && text.trim() !== "" ? text.trim() : approval.text;
    if (!store.claimApproval(approvalId)) {
      return;
    }
    this.deps.onChange(approval.conversationId);
    try {
      const outcome = await this.deps.carryOut(approval, edited);
      store.settleApproval(approvalId, "done", outcome.result, outcome.url, edited);
    } catch (error) {
      store.settleApproval(approvalId, "failed", error instanceof Error ? error.message : String(error), null, edited);
    }
    this.deps.onChange(approval.conversationId);
  }

  /**
   * Turns an approval card down.
   * @param approvalId The card.
   */
  decline(approvalId: number): void {
    const approval = this.deps.store.getApproval(approvalId);
    if (approval?.state !== "waiting") {
      return;
    }
    this.deps.store.settleApproval(approvalId, "declined", null, null);
    this.deps.onChange(approval.conversationId);
  }

  /**
   * Writes the reply: asks Opus, runs the tools it calls, and asks again with their results, until it answers
   * without a tool or runs out of rounds. Every message is saved as it comes, so the chat shows progress.
   * @param conversationId The conversation.
   * @param fromId The first message Opus is sent (a scheduled run's own), or null for the whole conversation.
   * @param signal Stops the reply.
   * @returns The final words, or the error, and how many cards are waiting for you.
   */
  private async answer(conversationId: number, fromId: number | null, signal: AbortSignal): Promise<{ text: string; error: string | null; waiting: number }> {
    const { store } = this.deps;
    /** Cards from this reply still waiting for your OK, for a scheduled run's notification. */
    const waiting = () => store.listApprovals(conversationId).filter((approval) => approval.state === "waiting" && (fromId === null || approval.messageId >= fromId)).length;
    try {
      for (let round = 0; round < MAX_ROUNDS; round++) {
        if (signal.aborted) {
          throw new Error("Stopped.");
        }
        const rows = store.listMessages(conversationId).filter((row) => fromId === null || row.id >= fromId);
        const reply = await this.deps.model.invoke(buildRequest(apiMessages(rows), this.deps.now(), this.deps.name()), { signal });
        const { content, stopReason } = readReply(reply);
        const messageId = store.addMessage(conversationId, "assistant", content, this.deps.now());
        this.deps.onChange(conversationId);
        const uses = content.filter((block) => block.type === "tool_use");
        if (stopReason !== "tool_use" || uses.length === 0) {
          return { text: textOf(content), error: null, waiting: waiting() };
        }
        const results: ContentBlock[] = [];
        const steps = [];
        for (const use of uses) {
          const outcome = await runTool(this.deps.tools, String(use.name), use.input);
          results.push({ type: "tool_result", tool_use_id: use.id, content: outcome.result, ...(outcome.isError ? { is_error: true } : {}) });
          if (outcome.step) {
            steps.push(outcome.step);
          }
          if (outcome.approval) {
            store.addApproval(conversationId, messageId, outcome.approval);
          }
        }
        store.addMessage(conversationId, "user", results, this.deps.now(), { steps });
        this.deps.onChange(conversationId);
      }
      const error = `${this.deps.name()} stopped after ${MAX_ROUNDS} steps without finishing. Ask again, maybe in smaller pieces.`;
      store.addMessage(conversationId, "assistant", [], this.deps.now(), { error });
      return { text: "", error, waiting: waiting() };
    } catch (error) {
      const message = signal.aborted ? "Stopped." : error instanceof Error ? error.message : String(error);
      store.addMessage(conversationId, "assistant", [], this.deps.now(), { error: message });
      return { text: "", error: message, waiting: waiting() };
    }
  }
}

/**
 * The Messages API request.
 * @param messages The conversation so far.
 * @param now The current time, so "today" and "tomorrow" mean the right days.
 * @param name The assistant's name, from Settings.
 * @returns The request body.
 */
export function buildRequest(messages: { role: string; content: ContentBlock[] }[], now: number, name: string): object {
  return {
    anthropic_version: "bedrock-2023-05-31",
    max_tokens: MAX_REPLY_TOKENS,
    system: systemPrompt(now, name),
    tools: TOOLS,
    messages,
  };
}

/**
 * Who the assistant is and how it works.
 * @param now The current time.
 * @param name The assistant's name, from Settings.
 * @returns The system prompt.
 */
export function systemPrompt(now: number, name: string): string {
  const date = new Date(now);
  const day = date.toLocaleDateString("en-US", { weekday: "long", year: "numeric", month: "long", day: "numeric" });
  const clock = date.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const iso = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return [
    `You are ${name}, Ryan Shillington's assistant inside Time Center, his Mac app that tracks his computer time, records and transcribes his calls, and keeps his TODO list.`,
    `It is ${day} (${iso}), ${clock}, time zone ${zone}. Weeks start on Monday.`,
    "Use the tools to look things up and to act. Never guess at his data: if a tool can tell you, call it. Call several tools in one turn when they don't depend on each other.",
    "Changes to his own TODO list and scheduled tasks happen at once; he can undo each from the chat, so don't ask permission for those.",
    "Anything other people would see (a Google Chat message, moving a Jira ticket, drafting a Jira ticket) becomes an approval card. Say in a few words that it's waiting for his OK; never say it was sent or done.",
    "Asked to do something regularly or at a later time (\"every weekday at 5\", \"Friday morning, list my open tickets\"), use schedule_task. Asked to be reminded about a TODO, use remind_todo.",
    "When a message comes from a scheduled task, just do the task and report; there's no one to ask questions of.",
    "Answer briefly, in plain words, like a capable colleague. You may use **bold** and lists with \"- \"; no headings or tables. Name TODOs by their text, not only their #id.",
  ].join("\n");
}

/**
 * Turns saved messages into the history Opus is sent, mended so the API accepts it: failed replies are left
 * out, two messages in a row from the same side are joined, every tool call is followed by its result (one
 * cut off reads as interrupted), it starts with something you said, and the oldest part is dropped when it's
 * too long.
 * @param rows The saved messages, oldest first.
 * @returns The messages.
 */
export function apiMessages(rows: readonly StoredMessage[]): { role: "user" | "assistant"; content: ContentBlock[] }[] {
  const merged: { role: "user" | "assistant"; content: ContentBlock[] }[] = [];
  for (const row of rows) {
    if (row.error !== null || row.content.length === 0) {
      continue;
    }
    const last = merged[merged.length - 1];
    if (last && last.role === row.role) {
      last.content = [...last.content, ...row.content];
    } else {
      merged.push({ role: row.role, content: [...row.content] });
    }
  }
  answerEveryToolCall(merged);
  return trimToBudget(merged);
}

/**
 * Puts a result after every tool call that has none (a reply cut off by an error or a quit), first in the
 * next message as the API requires.
 * @param messages The messages, changed in place.
 */
function answerEveryToolCall(messages: { role: "user" | "assistant"; content: ContentBlock[] }[]): void {
  for (let at = 0; at < messages.length; at++) {
    const message = messages[at];
    if (message.role !== "assistant") {
      continue;
    }
    const ids = message.content.filter((block) => block.type === "tool_use").map((block) => String(block.id));
    if (ids.length === 0) {
      continue;
    }
    let next = messages[at + 1];
    if (!next || next.role !== "user") {
      next = { role: "user", content: [] };
      messages.splice(at + 1, 0, next);
    }
    const answered = new Set(next.content.filter((block) => block.type === "tool_result").map((block) => String(block.tool_use_id)));
    const missing: ContentBlock[] = ids
      .filter((id) => !answered.has(id))
      .map((id) => ({ type: "tool_result", tool_use_id: id, content: "This was interrupted before it ran.", is_error: true }));
    const results = next.content.filter((block) => block.type === "tool_result");
    const rest = next.content.filter((block) => block.type !== "tool_result");
    next.content = [...missing, ...results, ...rest];
    if (next.content.length === 0) {
      next.content = [{ type: "text", text: "(continue)" }];
    }
  }
}

/**
 * Drops the oldest messages until the history fits, starting again at something you typed.
 * @param messages The messages.
 * @returns The ones kept.
 */
function trimToBudget(messages: { role: "user" | "assistant"; content: ContentBlock[] }[]): typeof messages {
  let start = 0;
  let size = JSON.stringify(messages).length;
  while (size > MAX_HISTORY_CHARS && start < messages.length - 1) {
    size -= JSON.stringify(messages[start]).length;
    start++;
  }
  while (start < messages.length && !startsAConversation(messages[start])) {
    start++;
  }
  if (start >= messages.length && messages.length > 0) {
    // No clean place to start inside the budget (every recent message of yours carries tool results): keep just
    // your last message, without the results, whose calls fell outside the history anyway.
    const last = [...messages].reverse().find((message) => message.role === "user");
    const words = last?.content.filter((block) => block.type !== "tool_result") ?? [];
    return [{ role: "user", content: words.length > 0 ? words : [{ type: "text", text: "(continue)" }] }];
  }
  return messages.slice(start);
}

/**
 * @param message A message.
 * @returns Whether a history may start with it: yours, with no tool results in it.
 */
function startsAConversation(message: { role: string; content: ContentBlock[] }): boolean {
  return message.role === "user" && !message.content.some((block) => block.type === "tool_result");
}

/**
 * Reads Opus's reply, keeping the text and tool calls.
 * @param reply The Messages API reply.
 * @returns Its content and why it stopped.
 */
export function readReply(reply: unknown): { content: ContentBlock[]; stopReason: string } {
  const body = (typeof reply === "object" && reply !== null ? reply : {}) as { content?: unknown; stop_reason?: unknown };
  if (!Array.isArray(body.content)) {
    throw new Error("Opus sent back something unreadable.");
  }
  const content = (body.content as ContentBlock[]).filter(
    (block) =>
      typeof block === "object" &&
      block !== null &&
      ((block.type === "text" && typeof block.text === "string" && block.text.trim() !== "") ||
        (block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string")),
  );
  if (content.length === 0) {
    content.push({ type: "text", text: "(No answer.)" });
  }
  return { content, stopReason: String(body.stop_reason ?? "") };
}

/**
 * Builds the chat's turns from the saved messages: each thing you said, then RyanBot's reply with the steps it
 * took and the cards it raised along the way.
 * @param rows The saved messages, oldest first.
 * @param approvals The conversation's approval cards.
 * @returns The turns.
 */
export function toTurns(rows: readonly StoredMessage[], approvals: readonly StoredApproval[]): AssistantTurn[] {
  const turns: AssistantTurn[] = [];
  for (const row of rows) {
    const typed = row.role === "user" ? row.content.filter((block) => block.type === "text" && !String(block.text).startsWith(APPROVAL_NOTE_TAG)) : [];
    if (row.role === "user" && typed.length > 0) {
      turns.push({
        id: row.id,
        role: "user",
        text: typed.map((block) => String(block.text)).join("\n\n"),
        at: row.at,
        steps: [],
        approvals: [],
        error: null,
        scheduled: row.scheduled,
      });
      continue;
    }
    let turn = turns[turns.length - 1];
    if (!turn || turn.role !== "assistant") {
      turn = { id: row.id, role: "assistant", text: "", at: row.at, steps: [], approvals: [], error: null, scheduled: false };
      turns.push(turn);
    }
    if (row.role === "assistant") {
      const text = textOf(row.content);
      turn.text = [turn.text, text].filter((part) => part !== "").join("\n\n");
      turn.approvals.push(...approvals.filter((approval) => approval.messageId === row.id).map(publicApproval));
    }
    turn.steps.push(
      ...row.steps.map((step, index) => ({ label: step.label, undoable: step.undo !== null, undone: step.undone, messageId: row.id, index })),
    );
    if (row.error !== null) {
      turn.error = row.error;
    }
  }
  return turns;
}

/**
 * Tells RyanBot how its cards ended since it last spoke.
 * @param approvals The cards.
 * @returns The note.
 */
export function approvalNote(approvals: readonly StoredApproval[]): string {
  const lines = approvals.map((approval) => {
    if (approval.state === "done") {
      return `- "${approval.title}": Ryan approved it and it was done.${approval.result ? ` ${approval.result}` : ""}`;
    }
    if (approval.state === "declined") {
      return `- "${approval.title}": Ryan declined it; it was not done.`;
    }
    return `- "${approval.title}": it failed: ${approval.result ?? "unknown error"}`;
  });
  return `${APPROVAL_NOTE_TAG}\nSince your last reply:\n${lines.join("\n")}\n</approval_updates>`;
}

/**
 * @param content Content blocks.
 * @returns Their text, joined.
 */
function textOf(content: readonly ContentBlock[]): string {
  return content
    .filter((block) => block.type === "text")
    .map((block) => String(block.text).trim())
    .filter((text) => text !== "")
    .join("\n\n");
}

/**
 * @param approval A saved card.
 * @returns It as the chat shows it.
 */
function publicApproval(approval: StoredApproval): AssistantApproval {
  const { id, kind, title, text, state, result, url } = approval;
  return { id, kind, title, text, state, result, url, firstTime: kind === "chat" && approval.payload.firstTime === true };
}

/**
 * Checks a TODO still exists before undoing a change to it.
 * @param tools The tools' TODO list.
 * @param id The TODO.
 */
function requireTodo(tools: ToolDeps, id: number): void {
  if (!tools.todos.getTodo(id)) {
    throw new Error("That TODO has since been deleted.");
  }
}
