import type { SprintTicketsReport, Todo, TodoSent } from "../../shared/ipc";
import type { StoredApproval } from "./AssistantStore";

/** What carrying out a card uses, injected for tests. */
export interface ApprovalDeps {
  /** Sends a Google Chat message the way the TODO popup does. */
  sendChat(destinationId: string, body: string, firstTime: boolean): Promise<Omit<TodoSent, "at" | "action">>;
  /** Moves a Jira ticket; answers with your sprint list after. */
  moveTicket(key: string, moveId: string): Promise<SprintTicketsReport>;
  /** Starts drafting a Jira ticket from a TODO in Claude Desktop. */
  draftJira(todo: Todo): Promise<Omit<TodoSent, "at">>;
  todos: { getTodo(id: number): Todo | null; addSent(id: number, sent: TodoSent): void };
  now(): number;
}

/**
 * Does what an approved card says.
 * @param deps Chat, Jira and the TODO list.
 * @param approval The card.
 * @param text The message as you edited it, for a Chat card.
 * @returns What happened, and a link to it.
 */
export async function carryOutApproval(
  deps: ApprovalDeps,
  approval: Pick<StoredApproval, "kind" | "payload">,
  text: string | null,
): Promise<{ result: string; url: string | null }> {
  const { payload } = approval;
  if (approval.kind === "chat") {
    if (!text) {
      throw new Error("The message is empty.");
    }
    const sent = await deps.sendChat(String(payload.destinationId), text, payload.firstTime === true);
    return { result: `Sent: ${sent.label}`, url: sent.url };
  }
  if (approval.kind === "move-ticket") {
    const key = String(payload.key);
    const report = await deps.moveTicket(key, String(payload.moveId));
    const ticket = report.tickets.find((each) => each.key === key);
    return { result: `${key} is now ${ticket?.status ?? String(payload.status)}.`, url: ticket?.url ?? null };
  }
  const todo = deps.todos.getTodo(Number(payload.todoId));
  if (!todo) {
    throw new Error("That TODO has since been deleted.");
  }
  const sent = await deps.draftJira(todo);
  deps.todos.addSent(todo.id, { ...sent, at: deps.now() });
  return { result: `Started: ${sent.label}`, url: sent.url };
}
