import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { AssistantStore, type StoredMessage } from "../../src/main/assistant/AssistantStore";
import {
  APPROVAL_NOTE_TAG,
  MAX_ROUNDS,
  RyanBot,
  type RyanBotDeps,
  apiMessages,
  readReply,
  toTurns,
} from "../../src/main/assistant/RyanBot";
import type { ToolDeps } from "../../src/main/assistant/assistantTools";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";

const NOW = new Date(2026, 11, 1, 9).getTime();

/** A reply that calls one tool. */
const toolCall = (name: string, input: object, id = `t-${name}`) => ({
  content: [{ type: "tool_use", id, name, input }],
  stop_reason: "tool_use",
});

/** A reply with only words. */
const words = (text: string) => ({ content: [{ type: "text", text }], stop_reason: "end_turn" });

describe("RyanBot", () => {
  let store: Store;
  let assistant: AssistantStore;
  let todos: TodoStore;
  let replies: unknown[];
  let requests: { messages: { role: string; content: { type: string; text?: string }[] }[] }[];
  let carryOut: Mock<RyanBotDeps["carryOut"]>;
  let bot: RyanBot;
  let botName: string;

  beforeEach(() => {
    store = new Store(":memory:");
    assistant = new AssistantStore(store.db);
    todos = new TodoStore(store.db);
    replies = [];
    requests = [];
    botName = "RyanBot";
    carryOut = vi.fn<RyanBotDeps["carryOut"]>(async () => ({ result: "Sent to Jane Doe", url: "https://chat.google.com/x" }));
    const tools: ToolDeps = {
      todos,
      tasks: assistant,
      workLog: async () => "<work_log/>",
      askCalls: async () => {
        throw new Error("not used");
      },
      meetings: () => [],
      sprintTickets: async () => ({ tickets: [], sprints: [], problem: null }),
      ticketMoves: async () => [],
      findChat: async () => [{ id: "person:jane@example.com", label: "Jane Doe (direct message)", firstTime: false }],
      chatUnavailable: () => null,
      now: () => NOW,
    };
    bot = new RyanBot({
      store: assistant,
      model: {
        invoke: async (body: object) => {
          requests.push(JSON.parse(JSON.stringify(body)));
          const next = replies.shift();
          if (next instanceof Error) {
            throw next;
          }
          return next ?? words("(out of script)");
        },
      },
      tools,
      carryOut,
      onChange: () => {},
      name: () => botName,
      now: () => NOW,
    });
  });

  afterEach(() => {
    store.close();
  });

  it("should go by the name chosen in Settings, in its instructions and its messages", async () => {
    botName = "Jeeves";
    replies.push(words("Hello."));
    const sent = bot.send(null, "Who are you?");
    expect(() => bot.send(sent.conversationId, "Again")).toThrow("Jeeves is still answering in this chat.");
    await sent.done;
    expect((requests[0] as unknown as { system: string }).system).toMatch(/^You are Jeeves, /);
  });

  it("should run the tools Opus calls, then show its answer with what it did", async () => {
    replies.push(toolCall("add_todo", { text: "Call Jane about the CAPA", section: "work" }), words("Added it to Work."));

    const sent = bot.send(null, "Add a TODO to call Jane about the CAPA");
    expect(bot.thread(sent.conversationId)?.busy).toBe(true);
    expect(await sent.done).toEqual({ text: "Added it to Work.", error: null, waiting: 0 });

    expect(todos.listTodos().map((todo) => todo.markdown)).toEqual(["Call Jane about the CAPA"]);
    const thread = bot.thread(sent.conversationId);
    expect(thread?.busy).toBe(false);
    expect(thread?.conversation.title).toBe("Add a TODO to call Jane about the CAPA");
    expect(thread?.turns.map((turn) => [turn.role, turn.text])).toEqual([
      ["user", "Add a TODO to call Jane about the CAPA"],
      ["assistant", "Added it to Work."],
    ]);
    expect(thread?.turns[1].steps).toMatchObject([{ label: "Added a Work TODO: Call Jane about the CAPA", undoable: true, undone: false }]);
    // The second request carried the tool's result back to Opus.
    expect(JSON.stringify(requests[1].messages[2])).toContain("tool_result");
  });

  it("should undo a step once", async () => {
    replies.push(toolCall("add_todo", { text: "Water plants", section: "personal" }), words("Done."));
    const sent = bot.send(null, "Remind me to water plants");
    await sent.done;
    const step = bot.thread(sent.conversationId)!.turns[1].steps[0];

    bot.undo(step.messageId, step.index);
    bot.undo(step.messageId, step.index);

    expect(todos.listTodos()).toEqual([]);
    expect(bot.thread(sent.conversationId)!.turns[1].steps[0].undone).toBe(true);
  });

  it("should raise a card for a Chat message, send it once on Approve, and tell Opus next time", async () => {
    replies.push(toolCall("send_chat_message", { to: "Jane", message: "Ryan asked me to check the CAPA." }), words("It's waiting for your OK."));
    const sent = bot.send(null, "Tell Jane I need the CAPA");
    await sent.done;
    const card = bot.thread(sent.conversationId)!.turns[1].approvals[0];
    expect(card).toMatchObject({ kind: "chat", state: "waiting", title: "Send a Google Chat message to Jane Doe (direct message)" });
    expect(carryOut).not.toHaveBeenCalled();

    await Promise.all([bot.approve(card.id, "Ryan needs the CAPA today."), bot.approve(card.id, "again")]);

    expect(carryOut).toHaveBeenCalledTimes(1);
    expect(carryOut.mock.calls[0][1]).toBe("Ryan needs the CAPA today.");
    expect(bot.thread(sent.conversationId)!.turns[1].approvals[0]).toMatchObject({ state: "done", text: "Ryan needs the CAPA today." });

    replies.push(words("Glad that went."));
    await bot.send(sent.conversationId, "Thanks").done;
    const lastUser = requests[requests.length - 1].messages.at(-1)!;
    expect(lastUser.content[0].text).toContain(APPROVAL_NOTE_TAG);
    expect(lastUser.content[0].text).toContain("Ryan approved it and it was done");
    // The note is for Opus only; the chat shows just what you typed.
    expect(bot.thread(sent.conversationId)!.turns.at(-2)?.text).toBe("Thanks");
  });

  it("should record a failed send on the card instead of throwing", async () => {
    carryOut.mockRejectedValueOnce(new Error("Chat said no"));
    replies.push(toolCall("send_chat_message", { to: "Jane", message: "Hi" }), words("Waiting."));
    const sent = bot.send(null, "Say hi to Jane");
    await sent.done;
    const card = bot.thread(sent.conversationId)!.turns[1].approvals[0];

    await bot.approve(card.id, null);

    expect(bot.thread(sent.conversationId)!.turns[1].approvals[0]).toMatchObject({ state: "failed", result: "Chat said no" });
  });

  it("should show a failed reply in the chat and leave it out of what Opus is sent next", async () => {
    replies.push(new Error("Bedrock said: throttled"));
    const sent = bot.send(null, "Hello");
    expect(await sent.done).toEqual({ text: "", error: "Bedrock said: throttled", waiting: 0 });
    expect(bot.thread(sent.conversationId)!.turns[1].error).toBe("Bedrock said: throttled");

    replies.push(words("Hi again."));
    await bot.send(sent.conversationId, "Hello?").done;
    expect(requests.at(-1)!.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Hello" }, { type: "text", text: "Hello?" }] }]);
  });

  it("should stop a reply that keeps calling tools", async () => {
    for (let round = 0; round < MAX_ROUNDS + 2; round++) {
      replies.push(toolCall("list_todos", {}, `t${round}`));
    }
    const sent = bot.send(null, "Loop");
    const done = await sent.done;
    expect(done.error).toMatch(/stopped after 12 steps/);
    expect(requests).toHaveLength(MAX_ROUNDS);
  });

  it("should stop a reply on Stop, cancelling the request in flight", async () => {
    let seen: AbortSignal | undefined;
    const slow = new RyanBot({
      store: assistant,
      model: {
        invoke: (_body: object, options?: { signal?: AbortSignal }) =>
          new Promise((_resolve, reject) => {
            seen = options?.signal;
            options?.signal?.addEventListener("abort", () => reject(new Error("killed")));
          }),
      },
      tools: (bot as unknown as { deps: RyanBotDeps }).deps.tools,
      carryOut,
      onChange: () => {},
      name: () => botName,
      now: () => NOW,
    });
    const sent = slow.send(null, "Think hard");
    await Promise.resolve();
    slow.stop(sent.conversationId);

    expect(seen?.aborted).toBe(true);
    expect((await sent.done).error).toBe("Stopped.");
    expect(slow.thread(sent.conversationId)?.busy).toBe(false);
  });

  it("should send a scheduled run only its own messages, not earlier runs'", async () => {
    replies.push(words("Day one summary."));
    const first = bot.send(null, "Sum up my day", { scheduled: true });
    await first.done;
    replies.push(words("Day two summary."));
    await bot.send(first.conversationId, "Sum up my day", { scheduled: true }).done;

    expect(requests.at(-1)!.messages).toEqual([{ role: "user", content: [{ type: "text", text: "Sum up my day" }] }]);
  });

  it("should put back a cancelled task on Undo", async () => {
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: { kind: "daily", time: "17:00", weekday: null, date: null } }, NOW, NOW);
    replies.push(toolCall("cancel_task", { id: taskId }), words("Cancelled."));
    const sent = bot.send(null, "Cancel the daily summary");
    await sent.done;
    expect(assistant.listTasks()).toEqual([]);

    const step = bot.thread(sent.conversationId)!.turns[1].steps[0];
    bot.undo(step.messageId, step.index);

    expect(assistant.listTasks()).toMatchObject([{ title: "Daily", prompt: "Sum up", nextRunAt: new Date(2026, 11, 1, 17).getTime() }]);
  });

  it("should refuse a second message while a reply is being written, and refuse an empty one", async () => {
    replies.push(words("One moment."));
    const sent = bot.send(null, "First");
    expect(() => bot.send(sent.conversationId, "Second")).toThrow(/still answering/);
    expect(() => bot.delete(sent.conversationId)).toThrow(/Wait/);
    await sent.done;
    expect(() => bot.send(sent.conversationId, "  ")).toThrow(/Write a message/);
  });
});

describe("apiMessages", () => {
  /** A saved message. */
  const row = (id: number, role: "user" | "assistant", content: StoredMessage["content"], error: string | null = null): StoredMessage => ({
    id,
    conversationId: 1,
    role,
    content,
    at: NOW,
    steps: [],
    error,
    scheduled: false,
  });

  it("should answer a tool call that was cut off, ahead of what you said next", () => {
    const messages = apiMessages([
      row(1, "user", [{ type: "text", text: "Add it" }]),
      row(2, "assistant", [{ type: "tool_use", id: "a", name: "add_todo", input: {} }]),
      row(3, "assistant", [], "Bedrock said: down"),
      row(4, "user", [{ type: "text", text: "Try again" }]),
    ]);
    expect(messages).toEqual([
      { role: "user", content: [{ type: "text", text: "Add it" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "a", name: "add_todo", input: {} }] },
      {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "a", content: "This was interrupted before it ran.", is_error: true },
          { type: "text", text: "Try again" },
        ],
      },
    ]);
  });

  it("should drop the oldest messages when too long and start at something you typed", () => {
    const big = "x".repeat(150_000);
    const messages = apiMessages([
      row(1, "user", [{ type: "text", text: big }]),
      row(2, "assistant", [{ type: "tool_use", id: "a", name: "list_todos", input: {} }]),
      row(3, "user", [{ type: "tool_result", tool_use_id: "a", content: big }]),
      row(4, "assistant", [{ type: "text", text: big }]),
      row(5, "user", [{ type: "text", text: "Latest" }]),
    ]);
    expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "Latest" }] }]);
  });

  it("should never come back empty when every recent message of yours carries tool results", () => {
    const big = "x".repeat(450_000);
    const messages = apiMessages([
      row(1, "user", [{ type: "text", text: "Old" }]),
      row(2, "assistant", [{ type: "tool_use", id: "a", name: "work_log", input: {} }]),
      row(3, "user", [{ type: "tool_result", tool_use_id: "a", content: big }, { type: "text", text: "And now?" }]),
    ]);
    expect(messages).toEqual([{ role: "user", content: [{ type: "text", text: "And now?" }] }]);
  });
});

describe("readReply", () => {
  it("should keep text and tool calls and drop anything else", () => {
    expect(
      readReply({
        content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "\n\n" }, { type: "text", text: "Hi" },{ type: "tool_use", id: "a", name: "x", input: {} }],
        stop_reason: "tool_use",
      }),
    ).toEqual({ content: [{ type: "text", text: "Hi" }, { type: "tool_use", id: "a", name: "x", input: {} }], stopReason: "tool_use" });
    expect(() => readReply({ message: "nope" })).toThrow(/unreadable/);
  });
});

describe("toTurns", () => {
  it("should hang each card on the reply whose tool call raised it", () => {
    const turns = toTurns(
      [
        { id: 1, conversationId: 1, role: "user", content: [{ type: "text", text: "Hi" }], at: NOW, steps: [], error: null, scheduled: true },
        { id: 2, conversationId: 1, role: "assistant", content: [{ type: "text", text: "Let me." }], at: NOW, steps: [], error: null, scheduled: false },
      ],
      [{ id: 9, conversationId: 1, messageId: 2, kind: "chat", title: "Send", text: "Hi", payload: {}, state: "waiting", result: null, url: null, reported: false }],
    );
    expect(turns[0].scheduled).toBe(true);
    expect(turns[1].approvals).toEqual([{ id: 9, kind: "chat", title: "Send", text: "Hi", state: "waiting", result: null, url: null, firstTime: false }]);
  });
});
