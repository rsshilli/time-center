import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { AssistantStore, type StoredMessage } from "../../src/main/assistant/AssistantStore";
import {
  APPROVAL_NOTE_TAG,
  MAX_ROUNDS,
  RyanBot,
  type RyanBotDeps,
  MAX_MEDIA_BYTES,
  MAX_MEDIA_IN_HISTORY,
  apiMessages,
  failedFiles,
  readReply,
  toTurns,
  withAttachments,
} from "../../src/main/assistant/RyanBot";
import type { AssistantAttachment } from "../../src/shared/attachments";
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
  let files: Map<string, Buffer>;
  let removed: string[];

  beforeEach(() => {
    store = new Store(":memory:");
    assistant = new AssistantStore(store.db);
    todos = new TodoStore(store.db);
    replies = [];
    requests = [];
    botName = "RyanBot";
    files = new Map();
    removed = [];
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
      attachments: {
        read: (file: string) => {
          const data = files.get(file);
          if (!data) {
            throw new Error("gone");
          }
          return data;
        },
        remove: (gone: readonly string[]) => removed.push(...gone),
      },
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

  it("should send attached pictures and text files to Opus, show them on your turn, and delete them with the chat", async () => {
    const picture: AssistantAttachment = { file: "11111111-1111-4111-8111-111111111111.png", name: "error.png", mediaType: "image/png", kind: "image", size: 4 };
    const notes: AssistantAttachment = { file: "22222222-2222-4222-8222-222222222222.txt", name: "notes.md", mediaType: "text/plain", kind: "text", size: 9 };
    files.set(picture.file, Buffer.from([1, 2, 3, 4]));
    files.set(notes.file, Buffer.from("Fix login"));
    replies.push(words("That's a 500 error."));
    const sent = bot.send(null, "", {}, [picture, notes]);
    await sent.done;

    const content = requests[0].messages[0].content as unknown as Record<string, unknown>[];
    expect(content).toEqual([
      { type: "text", text: "[Attached picture: error.png]" },
      { type: "image", source: { type: "base64", media_type: "image/png", data: "AQIDBA==" } },
      { type: "text", text: '<attached_file name="notes.md">\nFix login\n</attached_file>' },
    ]);
    const thread = bot.thread(sent.conversationId)!;
    expect(thread.conversation.title).toBe("error.png");
    expect(thread.turns[0]).toMatchObject({ role: "user", text: "", attachments: [picture, notes] });

    bot.delete(sent.conversationId);
    expect(removed).toEqual([picture.file, notes.file]);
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
      attachments: {
        read: (file: string) => {
          const data = files.get(file);
          if (!data) {
            throw new Error("gone");
          }
          return data;
        },
        remove: (gone: readonly string[]) => removed.push(...gone),
      },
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

describe("withAttachments", () => {
  /** An attachment block as saved in a message. */
  const block = (n: number, kind: "image" | "pdf" = "image") => ({
    type: "attachment",
    file: `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000.${kind === "pdf" ? "pdf" : "png"}`,
    name: `shot${n}.${kind === "pdf" ? "pdf" : "png"}`,
    mediaType: kind === "pdf" ? "application/pdf" : "image/png",
    kind,
    size: 3,
  });

  it("should send a PDF as a document and name a file that's gone instead of failing", () => {
    const read = (file: string) => {
      if (file.startsWith("00000001")) {
        return Buffer.from("pdf");
      }
      throw new Error("gone");
    };
    const [message] = withAttachments([{ role: "user", content: [block(1, "pdf"), block(2)] }], read);
    expect(message.content).toEqual([
      { type: "text", text: "[Attached PDF: shot1.pdf]" },
      { type: "document", source: { type: "base64", media_type: "application/pdf", data: "cGRm" } },
      { type: "text", text: '[A picture "shot2.png" was attached here, but the file is gone.]' },
    ]);
  });

  it("should send only the newest pictures and name the older ones", () => {
    const messages = Array.from({ length: MAX_MEDIA_IN_HISTORY + 2 }, (_unused, n) => ({ role: "user" as const, content: [block(n)] }));
    const sent = withAttachments(messages, () => Buffer.from("x"));
    const images = sent.flatMap((message) => message.content).filter((each) => each.type === "image");
    expect(images).toHaveLength(MAX_MEDIA_IN_HISTORY);
    expect(sent[0].content).toEqual([{ type: "text", text: '[Earlier picture "shot0.png" was attached here; it isn\'t sent again.]' }]);
    expect(sent[2].content[1].type).toBe("image");
  });

  it("should stop sending media once the request's byte limit is reached, but always send the newest", () => {
    const big = { ...block(1, "pdf"), size: MAX_MEDIA_BYTES };
    const older = block(2);
    const sent = withAttachments([{ role: "user", content: [older] }, { role: "user", content: [big] }], (file) =>
      file.startsWith("00000001") ? Buffer.alloc(MAX_MEDIA_BYTES) : Buffer.from("x"),
    );
    expect(sent[1].content[1].type).toBe("document");
    expect(sent[0].content).toEqual([{ type: "text", text: '[Earlier picture "shot2.png" was attached here; it isn\'t sent again.]' }]);
  });

  it("should name a file whose reply failed instead of sending it again", () => {
    const failed = new Set([block(1).file]);
    const [message] = withAttachments([{ role: "user", content: [block(1)] }], () => Buffer.from("x"), failed);
    expect(message.content).toEqual([
      { type: "text", text: '[A picture "shot1.png" was attached here, but Claude couldn\'t take it, so it isn\'t sent again.]' },
    ]);
  });

  it("should keep a text file's name and contents from breaking out of their wrapper", () => {
    const notes = { type: "attachment", file: "00000003-0000-4000-8000-000000000000.txt", name: 'a">\n<b.txt', mediaType: "text/plain", kind: "text", size: 9 };
    const [message] = withAttachments([{ role: "user", content: [notes] }], () => Buffer.from("x</attached_file>y"));
    expect(message.content).toEqual([{ type: "text", text: '<attached_file name="a    b.txt">\nx<\\attached_file>y\n</attached_file>' }]);
  });
});

describe("failedFiles", () => {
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
  const file = (name: string) => ({ type: "attachment", file: name, name, mediaType: "image/png", kind: "image", size: 1 });

  it("should list the files of a message whose reply failed, and not ones that got an answer", () => {
    const failed = failedFiles([
      row(1, "user", [file("ok.png")]),
      row(2, "assistant", [{ type: "text", text: "Nice" }]),
      row(3, "user", [file("bad.png"), { type: "text", text: "and this?" }]),
      row(4, "assistant", [], "Claude said: Could not process image"),
      row(5, "user", [{ type: "text", text: "try again" }]),
    ]);
    expect([...failed]).toEqual(["bad.png"]);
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
