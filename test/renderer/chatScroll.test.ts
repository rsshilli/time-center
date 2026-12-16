import { describe, expect, it } from "vitest";
import { contentKey, isAtEnd, newestOwnMessage } from "../../src/renderer/chatScroll";
import type { AssistantTurn } from "../../src/shared/assistant";

/**
 * Builds a turn.
 * @param id The turn's id.
 * @param over What differs from a short finished reply.
 * @returns The turn.
 */
function turn(id: number, over: Partial<AssistantTurn> = {}): AssistantTurn {
  return {
    id,
    role: "assistant",
    text: "Hello",
    at: 0,
    steps: [],
    approvals: [],
    error: null,
    scheduled: false,
    attachments: [],
    nextSteps: [],
    nudge: null,
    reaction: null,
    parts: [],
    ...over,
  };
}

describe("contentKey", () => {
  it("should change when a reply grows, a turn is added, a step runs or a reply fails", () => {
    const before = contentKey([turn(1)]);
    expect(contentKey([turn(1, { text: "Hello there" })])).not.toBe(before);
    expect(contentKey([turn(1), turn(2)])).not.toBe(before);
    expect(contentKey([turn(1, { steps: [{ label: "Looked", undoable: false, undone: false, messageId: 1, index: 0 }] })])).not.toBe(before);
    expect(contentKey([turn(1, { error: "Failed" })])).not.toBe(before);
  });

  it("should stay the same for a reaction or a read mark", () => {
    const before = contentKey([turn(1, { role: "user", nudge: "waiting" })]);
    expect(contentKey([turn(1, { role: "user", nudge: "read", reaction: "👍" })])).toBe(before);
  });

  it("should go back to what it was when a quiet check-in's words are removed", () => {
    const before = contentKey([turn(1)]);
    expect(contentKey([turn(1), turn(2, { scheduled: true })].slice(0, 1))).toBe(before);
  });
});

describe("newestOwnMessage", () => {
  it("should find the last message you typed, not a reply or a scheduled task's message", () => {
    expect(newestOwnMessage([turn(1, { role: "user" }), turn(2, { role: "user", scheduled: true }), turn(3)])).toBe(1);
  });

  it("should return null when you haven't typed anything", () => {
    expect(newestOwnMessage([turn(1)])).toBeNull();
  });
});

describe("isAtEnd", () => {
  it("should be true at the end or a few pixels from it, and false further up", () => {
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 600 })).toBe(true);
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 590 })).toBe(true);
    expect(isAtEnd({ scrollHeight: 1000, clientHeight: 400, scrollTop: 500 })).toBe(false);
  });
});
