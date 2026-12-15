import { describe, expect, it, vi } from "vitest";
import { type ApprovalDeps, carryOutApproval } from "../../src/main/assistant/approvals";
import type { Todo } from "../../src/shared/ipc";

const NOW = new Date(2026, 11, 1, 9).getTime();
const TODO: Todo = { id: 4, markdown: "Fix the export", section: "work", parentId: null, createdAt: NOW, doneAt: null, source: null, sent: [], remindAt: null };

/** Fakes for everything a card can do. */
function fakes(): ApprovalDeps & { addSent: ReturnType<typeof vi.fn> } {
  const addSent = vi.fn();
  return {
    sendChat: vi.fn(async () => ({ label: "Google Chat · Jane Doe", url: "https://chat.google.com/dm/1" })),
    moveTicket: vi.fn(async () => ({
      tickets: [{ key: "QI-12", summary: "x", type: "Task", status: "Code Review", statusCategory: "indeterminate" as const, url: "https://jira/QI-12" }],
      sprints: [],
      problem: null,
    })),
    draftJira: vi.fn(async () => ({ action: "jira-draft", label: "Claude Desktop", url: null })),
    todos: { getTodo: (id: number) => (id === TODO.id ? TODO : null), addSent },
    addSent,
    now: () => NOW,
  };
}

describe("carryOutApproval", () => {
  it("should send the Chat message as edited, to the destination the card named", async () => {
    const deps = fakes();
    const done = await carryOutApproval(deps, { kind: "chat", payload: { destinationId: "person:jane@x.com", firstTime: true } }, "Edited text");
    expect(deps.sendChat).toHaveBeenCalledWith("person:jane@x.com", "Edited text", true);
    expect(done).toEqual({ result: "Sent: Google Chat · Jane Doe", url: "https://chat.google.com/dm/1" });
    await expect(carryOutApproval(deps, { kind: "chat", payload: {} }, null)).rejects.toThrow(/empty/);
  });

  it("should move the ticket with the card's move and link to it", async () => {
    const deps = fakes();
    const done = await carryOutApproval(deps, { kind: "move-ticket", payload: { key: "QI-12", moveId: "21", status: "Code Review" } }, null);
    expect(deps.moveTicket).toHaveBeenCalledWith("QI-12", "21");
    expect(done).toEqual({ result: "QI-12 is now Code Review.", url: "https://jira/QI-12" });
  });

  it("should start the Jira draft and record it on the TODO, or refuse when the TODO is gone", async () => {
    const deps = fakes();
    await carryOutApproval(deps, { kind: "jira-draft", payload: { todoId: 4 } }, null);
    expect(deps.addSent).toHaveBeenCalledWith(4, { action: "jira-draft", label: "Claude Desktop", url: null, at: NOW });
    await expect(carryOutApproval(deps, { kind: "jira-draft", payload: { todoId: 99 } }, null)).rejects.toThrow(/deleted/);
  });
});
