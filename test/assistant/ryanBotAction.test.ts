import { describe, expect, it, vi } from "vitest";
import { ryanBotAction, ryanBotText } from "../../src/main/assistant/ryanBotAction";
import { MAX_ASSISTANT_MESSAGE_CHARS } from "../../src/shared/assistant";
import type { Todo } from "../../src/shared/ipc";

/** A TODO with only the fields the action reads filled in. */
const todo = (fields: Partial<Todo> = {}): Todo => ({ id: 42, markdown: "Reply to Dana about the **audit**", source: null, ...fields }) as Todo;

describe("ryanBotAction", () => {
  it("should start a new chat with the item, open it, and say where it went", async () => {
    const send = vi.fn(() => ({ conversationId: 7, done: Promise.resolve({ text: "", error: null, waiting: 0 }) }));
    const show = vi.fn();
    const action = ryanBotAction({ bot: { send }, name: () => "Jeeves", callTranscript: () => null, show });

    expect(action.label).toBe("Send to Jeeves");
    expect(action.unavailable()).toBeNull();
    await expect(action.run(todo())).resolves.toEqual({ action: "ryanbot", label: "Jeeves chat", url: "#/ryanbot/7" });
    expect(send).toHaveBeenCalledWith(null, "Help me get this done. It's TODO #42 on my list:\n\nReply to Dana about the **audit**");
    expect(show).toHaveBeenCalledWith(7);
  });

  it("should not open anything when the message can't be sent", async () => {
    const show = vi.fn();
    const send = vi.fn(() => {
      throw new Error("Write a message");
    });
    const action = ryanBotAction({ bot: { send }, name: () => "RyanBot", callTranscript: () => null, show });
    await expect(action.run(todo())).rejects.toThrow("Write a message");
    expect(show).not.toHaveBeenCalled();
  });
});

describe("ryanBotText", () => {
  it("should cut a long item to what one message may hold", () => {
    const text = ryanBotText(todo({ markdown: "x".repeat(MAX_ASSISTANT_MESSAGE_CHARS * 2) }), { callTranscript: () => null });
    expect(text.length).toBe(MAX_ASSISTANT_MESSAGE_CHARS);
    expect(text.startsWith("Help me get this done. It's TODO #42")).toBe(true);
  });
});
