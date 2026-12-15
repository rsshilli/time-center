import { reminderText } from "../../shared/reminders";
import type { Todo } from "../../shared/ipc";
import { splitNextSteps } from "./RyanBot";

/** The most of a scheduled task's answer quoted in the main chat. */
const MAX_ANSWER_QUOTE_CHARS = 400;

/**
 * The note a TODO reminder posts in the main chat, with a link to the TODO tab.
 * @param todo The TODO that came back.
 * @returns The note, in Markdown.
 */
export function reminderNote(todo: Pick<Todo, "markdown" | "section">): string {
  const section = todo.section === "personal" ? "Personal" : "Work";
  return `⏰ **Reminder** (${section} TODO): ${reminderText(todo.markdown)} · [Open TODOs](#/todos)`;
}

/**
 * The note a scheduled task's answer posts in the main chat: what ran, whether cards wait for an OK, the start of
 * the answer, and a link to its chat.
 * @param title The task's title.
 * @param conversationId The chat it answered in.
 * @param text Its answer, or why it failed.
 * @param failed Whether it failed.
 * @param waiting How many of its cards wait for an OK.
 * @returns The note, in Markdown.
 */
export function taskAnswerNote(title: string, conversationId: number, text: string, failed: boolean, waiting: number): string {
  const name = title.replace(/[*_`[\]]/g, "");
  const link = `[Open the chat](#/ryanbot/${conversationId})`;
  if (failed) {
    return `⚠️ Scheduled task **${name}** couldn't finish: ${flatten(text) || "no reason given"} · ${link}`;
  }
  const needs = waiting > 0 ? ` ${waiting === 1 ? "1 card waits" : `${waiting} cards wait`} for your OK.` : "";
  const answer = flatten(splitNextSteps(text).text);
  const quote = answer.length > MAX_ANSWER_QUOTE_CHARS ? `${answer.slice(0, MAX_ANSWER_QUOTE_CHARS - 1)}…` : answer;
  return [`🗓️ Scheduled task **${name}** ran.${needs} ${link}`, quote === "" ? "" : `> ${quote}`].filter((line) => line !== "").join("\n\n");
}

/**
 * Text on one line, so it quotes cleanly.
 * @param text The text.
 * @returns It with runs of spaces and line breaks made single spaces.
 */
function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}
