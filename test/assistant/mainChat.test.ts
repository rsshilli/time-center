import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import type { AgentRequest, AgentResult } from "../../src/main/assistant/ClaudeAgent";
import { RyanBot, type RyanBotDeps, checkInPrompt, notifyLine, postedSince, recentPosts, toTurns } from "../../src/main/assistant/RyanBot";
import type { ToolDeps } from "../../src/main/assistant/assistantTools";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";

const NOW = new Date(2026, 11, 14, 10).getTime();
const HOUR = 3_600_000;
const WORKSPACE = mkdtempSync(join(tmpdir(), "rb-main-"));

/** What the fake Claude Code does with one request. */
type Script = (request: AgentRequest) => Promise<Partial<AgentResult>>;

/** A reply with only words. */
const say =
  (text: string): Script =>
  async (request) => {
    request.onEvent({ type: "assistant", content: [{ type: "text", text }] });
    return { text };
  };

describe("RyanBot's main chat", () => {
  let store: Store;
  let assistant: AssistantStore;
  let scripts: Script[];
  let requests: AgentRequest[];
  let now: number;
  let bot: RyanBot;

  beforeEach(() => {
    store = new Store(":memory:");
    assistant = new AssistantStore(store.db);
    scripts = [];
    requests = [];
    now = NOW;
    const todos = new TodoStore(store.db);
    const deps: RyanBotDeps = {
      qbdcodeGuard: () => null,
      store: assistant,
      agent: {
        run: async (request) => {
          requests.push(request);
          const script = scripts.shift() ?? say("(out of script)");
          return { sessionId: "s1", isError: false, text: "", costUsd: null, ...(await script(request)) };
        },
      },
      mcp: { open: async () => ({ config: { type: "http", url: "http://127.0.0.1:1/mcp", headers: {} }, close: () => {} }) },
      workspace: { dir: WORKSPACE, ensure: vi.fn(), context: () => "", todayNotes: () => "memory/today.md" },
      tools: {
        todos,
        tasks: assistant,
        workLog: async () => "",
        askCalls: async () => {
          throw new Error("not used");
        },
        meetings: () => [],
        sprintTickets: async () => ({ tickets: [], sprints: [], problem: null }),
        ticketMoves: async () => [],
        findChat: async () => [],
        chatUnavailable: () => null,
        readChat: async () => "",
        now: () => now,
      } satisfies ToolDeps,
      carryOut: async () => ({ result: "", url: null }),
      onChange: () => {},
      attachments: { read: () => Buffer.from(""), remove: () => {} },
      name: () => "RyanBot",
      now: () => now,
    };
    bot = new RyanBot(deps);
  });

  afterEach(() => {
    store.close();
  });

  it("should list the main chat first, start it once, and keep it out of pinning and deleting", () => {
    const side = assistant.createConversation("Side", NOW);
    assistant.setPinned(side, true);

    const list = bot.list();
    const mainId = bot.mainChat();

    expect(list.map((chat) => chat.title)).toEqual(["Main", "Side"]);
    expect(list[0]).toMatchObject({ id: mainId, main: true, pinned: false });
    expect(bot.list().filter((chat) => chat.main)).toHaveLength(1);
    expect(() => bot.delete(mainId)).toThrow(/can't be deleted/);
    expect(() => bot.setPinned(mainId, true)).toThrow(/stays at the top/);
  });

  it("should post a check-in's news without showing its prompt, and pop up the line it marked important", async () => {
    scripts.push(say("<react>☕</react>- Jane is waiting on your reply about the deck.\n<notify>Jane needs the deck today</notify>"));

    const result = await bot.checkIn("brief");

    expect(result).toMatchObject({ posted: true, notify: "Jane needs the deck today", error: null });
    const turns = bot.thread(result.conversationId)!.turns;
    expect(turns).toHaveLength(1);
    expect(turns[0]).toMatchObject({ role: "assistant", text: "- Jane is waiting on your reply about the deck." });
    expect(requests[0].resume).toBeNull();
    expect(JSON.stringify(requests[0].content)).toContain("Morning brief");
  });

  it("should replace the posts Ryan hasn't looked at with one updated post, and show the check-in all of them", async () => {
    bot.mainChat();
    now += 1000;
    scripts.push(say("- Jane is waiting on the deck."));
    const { conversationId } = await bot.checkIn("brief");
    now += HOUR;
    bot.postNote("⏰ Reminder: send the invoice");
    scripts.push(say("- Jane is waiting on the deck.\n- Frank wants a review."));

    await bot.checkIn("hourly");

    const prompt = JSON.stringify(requests[1].content);
    expect(prompt).toContain("REPLACES the unread post");
    expect(prompt.match(/Jane is waiting on the deck/g)).toHaveLength(1);
    expect(bot.thread(conversationId)!.turns.map((turn) => turn.text)).toEqual([
      "⏰ Reminder: send the invoice",
      "- Jane is waiting on the deck.\n- Frank wants a review.",
    ]);
  });

  it("should keep an unread post when the next check-in finds nothing new or fails", async () => {
    bot.mainChat();
    now += 1000;
    scripts.push(say("- Jane is waiting."));
    const { conversationId } = await bot.checkIn("brief");
    now += HOUR;
    scripts.push(say("NOTHING_NEW"));
    await bot.checkIn("hourly");
    now += HOUR;
    scripts.push(async () => ({ isError: true, text: "Overloaded" }));
    await bot.checkIn("hourly");

    expect(bot.thread(conversationId)!.turns.map((turn) => turn.text)).toEqual(["- Jane is waiting."]);
  });

  it("should add a separate post once Ryan has looked at the last one", async () => {
    bot.mainChat();
    now += 1000;
    scripts.push(say("- Jane is waiting."));
    const { conversationId } = await bot.checkIn("brief");
    now += 1000;
    bot.markSeen(conversationId);
    now += HOUR;
    scripts.push(say("- Frank wants a review."));

    await bot.checkIn("hourly");

    expect(JSON.stringify(requests[1].content)).not.toContain("REPLACES");
    expect(bot.thread(conversationId)!.turns.map((turn) => turn.text)).toEqual(["- Jane is waiting.", "- Frank wants a review."]);
  });

  it("should keep a post Ryan opens while its replacement is being written", async () => {
    bot.mainChat();
    now += 1000;
    scripts.push(say("- Jane is waiting."));
    const { conversationId } = await bot.checkIn("brief");
    now += HOUR;
    scripts.push(async (request) => {
      bot.markSeen(conversationId);
      now += 1000;
      return say("- Jane is waiting.\n- Frank wants a review.")(request);
    });

    await bot.checkIn("hourly");

    expect(bot.thread(conversationId)!.turns).toHaveLength(2);
  });

  it("should leave nothing behind when a check-in finds nothing new or fails", async () => {
    scripts.push(say("NOTHING_NEW"));
    const quiet = await bot.checkIn("hourly");
    scripts.push(async () => ({ isError: true, text: "Claude is signed out." }));
    const failed = await bot.checkIn("hourly");

    expect(quiet).toMatchObject({ posted: false, notify: null, error: null });
    expect(failed).toMatchObject({ posted: false, error: "Claude is signed out." });
    expect(assistant.listMessages(quiet.conversationId)).toEqual([]);
  });

  it("should tell a check-in which side chats need Ryan and what it already posted today", async () => {
    const side = assistant.createConversation("Deck review", NOW - HOUR);
    assistant.addMessage(side, "assistant", [{ type: "text", text: "Done." }], NOW - HOUR);
    scripts.push(say("- Earlier news."), say("NOTHING_NEW"));
    await bot.checkIn("hourly");
    now += HOUR;

    await bot.checkIn("hourly");

    const prompt = JSON.stringify(requests[1].content);
    expect(prompt).toContain(`[Deck review](#/ryanbot/${side})`);
    expect(prompt).toContain("a reply he hasn't read");
    expect(prompt).toContain("Earlier news.");
  });

  it("should give the session what check-ins and notes posted when Ryan answers in the main chat", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Hi."));
    await bot.send(mainId, "Morning").done;
    scripts.push(say("- Reply to Jane."));
    await bot.checkIn("hourly");
    bot.postNote("⏰ **Reminder**: Send the invoice");
    scripts.push(say("On it."));

    await bot.send(mainId, "Do the first one").done;

    const request = requests.at(-1)!;
    expect(request.resume).toBe("s1");
    const text = JSON.stringify(request.content);
    expect(text).toContain("Reply to Jane.");
    expect(text).toContain("Send the invoice");
    expect(text).not.toContain("Hi.");
  });

  it("should give the session a check-in's news even when the check-in searched with a tool first", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Hi."));
    await bot.send(mainId, "Morning").done;
    scripts.push(async (request) => {
      request.onEvent({ type: "assistant", content: [{ type: "tool_use", id: "g1", name: "mcp__claude_ai_Gmail__search_threads", input: { query: "is:unread" } }] });
      request.onEvent({ type: "tool_results", content: [{ type: "tool_result", tool_use_id: "g1", content: "3 threads" }] });
      request.onEvent({ type: "assistant", content: [{ type: "text", text: "- Jane is waiting on the deck." }] });
      return { text: "- Jane is waiting on the deck." };
    });
    await bot.checkIn("hourly");
    scripts.push(say("Drafting it."));

    await bot.send(mainId, "Do that one").done;

    expect(JSON.stringify(requests.at(-1)!.content)).toContain("Jane is waiting on the deck.");
  });

  it("should keep a note that arrives during a check-in that finds nothing new", async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    scripts.push(async (request) => {
      await gate;
      request.onEvent({ type: "assistant", content: [{ type: "text", text: "NOTHING_NEW" }] });
      return { text: "NOTHING_NEW" };
    });
    const running = bot.checkIn("hourly");
    await Promise.resolve();

    bot.postNote("⏰ **Reminder**: Call the bank");
    release();
    const result = await running;

    expect(result.posted).toBe(false);
    expect(bot.thread(result.conversationId)!.turns.map((turn) => turn.text)).toEqual(["⏰ **Reminder**: Call the bank"]);
  });

  it("should hold a message typed during a check-in, then answer it in the normal way once the check-in is over", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Hi."));
    await bot.send(mainId, "Morning").done;
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    scripts.push(async (request) => {
      await gate;
      request.onEvent({ type: "assistant", content: [{ type: "text", text: "NOTHING_NEW" }] });
      return { text: "NOTHING_NEW" };
    });
    const running = bot.checkIn("hourly");
    await Promise.resolve();

    scripts.push(say("Sure, 42."));
    const typed = bot.send(mainId, "What's 6 times 7?");
    expect(bot.thread(mainId)!.turns.at(-1)).toMatchObject({ text: "What's 6 times 7?", nudge: "waiting" });
    release();
    await running;
    const reply = await typed.done;

    expect(reply).toMatchObject({ text: "Sure, 42.", error: null });
    expect(requests.at(-1)!.resume).toBe("s1");
    expect(bot.thread(mainId)!.turns.map((turn) => turn.text)).toEqual(["Morning", "Hi.", "What's 6 times 7?", "Sure, 42."]);
  });

  it("should leave cards you answered in the main chat for your next message, not a check-in", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Hi."));
    await bot.send(mainId, "Morning").done;
    const reply = assistant.listMessages(mainId).at(-1)!;
    const card = assistant.addApproval(mainId, reply.id, { kind: "chat", title: "Send a Google Chat message to Jane", text: "Hi Jane", payload: {} });
    assistant.settleApproval(card, "declined", null, null);
    scripts.push(say("- Nothing much."), say("Ok."));

    await bot.checkIn("brief");
    expect(JSON.stringify(requests.at(-1)!.content)).not.toContain("Send a Google Chat message to Jane");
    await bot.send(mainId, "Thanks").done;

    expect(JSON.stringify(requests.at(-1)!.content)).toContain("Send a Google Chat message to Jane");
  });

  it("should start the main chat without YOLO and keep its name", () => {
    const mainId = bot.mainChat();
    expect(assistant.getConversation(mainId)?.yolo).toBe(false);
    expect(() => bot.rename(mainId, "Inbox")).toThrow(/keeps its name/);
  });

  it("should branch a check-in post or a note on its own, without an earlier message of Ryan's", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Hi."));
    await bot.send(mainId, "Morning").done;
    scripts.push(say("- Jane is waiting on the deck."));
    await bot.checkIn("hourly");
    bot.postNote("⏰ **Reminder**: Call the bank");
    const [, , post, note] = bot.thread(mainId)!.turns;

    const fromPost = bot.branch(mainId, post.id);
    const fromNote = bot.branch(mainId, note.id);

    expect(bot.thread(fromPost)!.turns.map((turn) => turn.text)).toEqual(["- Jane is waiting on the deck."]);
    expect(bot.thread(fromNote)!.turns.map((turn) => turn.text)).toEqual(["⏰ **Reminder**: Call the bank"]);
  });

  it("should leave a scheduled task's unread chat out of the chats needing Ryan, unless a card waits there", () => {
    const taskChat = assistant.createConversation("End of day", NOW, assistant.addTask({ title: "End of day", prompt: "Sum up", schedule: { kind: "weekdays", time: "17:00", weekday: null, date: null } }, null, NOW));
    assistant.markSeen(taskChat, NOW - 1000);
    assistant.addMessage(taskChat, "assistant", [{ type: "text", text: "You spent 6 h on QI-12." }], NOW);

    expect(assistant.chatsNeedingYou(NOW)).toEqual([]);
  });

  it("should hold a note that arrives mid-reply until the reply is done, then show it as its own turn", async () => {
    const mainId = bot.mainChat();
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    scripts.push(async (request) => {
      await gate;
      request.onEvent({ type: "assistant", content: [{ type: "text", text: "All done." }] });
      return { text: "All done." };
    });
    const sent = bot.send(mainId, "Tidy up");

    bot.postNote("⏰ **Reminder**: Call the bank");
    expect(assistant.listMessages(mainId).some((row) => JSON.stringify(row.content).includes("Call the bank"))).toBe(false);
    release();
    await sent.done;

    expect(bot.thread(mainId)!.turns.map((turn) => turn.text)).toEqual(["Tidy up", "All done.", "⏰ **Reminder**: Call the bank"]);
  });

  it("should turn a reply and the question before it into a new chat that reads them as its history", async () => {
    const mainId = bot.mainChat();
    scripts.push(say("Three people commented on the deck."));
    await bot.send(mainId, "Any feedback on the deck?").done;
    const reply = bot.thread(mainId)!.turns[1];

    const branched = bot.branch(mainId, reply.id);
    scripts.push(say("Starting with Jane's."));
    await bot.send(branched, "Let's work through them").done;

    expect(branched).not.toBe(mainId);
    expect(bot.thread(branched)!.turns.map((turn) => turn.text)).toEqual([
      "Any feedback on the deck?",
      "Three people commented on the deck.",
      "Let's work through them",
      "Starting with Jane's.",
    ]);
    const request = requests.at(-1)!;
    expect(request.resume).toBeNull();
    expect(JSON.stringify(request.content)).toContain("Three people commented on the deck.");
    expect(() => bot.branch(mainId, bot.thread(mainId)!.turns[0].id)).toThrow(/Only a reply/);
  });

  it("should count a chat's new replies as unread until it's marked seen", async () => {
    const side = assistant.createConversation("Side", NOW);
    assistant.markSeen(side, NOW);
    now += 1_000;
    assistant.addMessage(side, "assistant", [{ type: "text", text: "Here you go." }], now);

    expect(assistant.getConversation(side)?.unread).toBe(true);
    expect(assistant.chatsNeedingYou(now)).toMatchObject([{ id: side, unread: true, waiting: 0 }]);
    now += 1_000;
    bot.markSeen(side);
    expect(assistant.getConversation(side)?.unread).toBe(false);
    expect(assistant.chatsNeedingYou(now)).toEqual([]);
  });
});

describe("main chat helpers", () => {
  it("should read the first non-empty notify line and cut a long one", () => {
    expect(notifyLine("News.\n<notify>  </notify><notify>Meeting   in 5 minutes</notify>")).toBe("Meeting in 5 minutes");
    expect(notifyLine("Nothing urgent.")).toBeNull();
    expect(notifyLine(`<notify>${"x".repeat(300)}</notify>`)).toHaveLength(200);
  });

  it("should never show a notify tag in the chat", () => {
    const turns = toTurns([{ id: 1, conversationId: 1, role: "assistant", content: [{ type: "text", text: "Hi.\n<notify>Ping</notify>" }], at: NOW, steps: [], error: null, scheduled: false }], []);
    expect(turns[0].text).toBe("Hi.");
  });

  it("should ask the brief always to post and an hourly check-in to say NOTHING_NEW when there's no news", () => {
    expect(checkInPrompt("brief", NOW, [], "")).toContain("Always post the brief");
    expect(checkInPrompt("now", NOW, [], "")).toMatch(/pressed "Check in now"[\s\S]*say so in one line/);
    expect(checkInPrompt("now", NOW, [], "")).not.toContain("NOTHING_NEW");
    const hourly = checkInPrompt("hourly", NOW, [{ id: 4, title: "Deck [v2]", waiting: 2, unread: false }], "");
    expect(hourly).toContain("NOTHING_NEW");
    expect(hourly).toContain("- [Deck v2](#/ryanbot/4): 2 cards wait for his OK");
  });

  it("should keep only the last day's posts, and nothing Ryan said", () => {
    const rows = [
      { id: 1, conversationId: 1, role: "assistant" as const, content: [{ type: "text", text: "Old news" }], at: NOW - 25 * HOUR, steps: [], error: null, scheduled: true },
      { id: 2, conversationId: 1, role: "user" as const, content: [{ type: "text", text: "Thanks" }], at: NOW - HOUR, steps: [], error: null, scheduled: false },
      { id: 3, conversationId: 1, role: "assistant" as const, content: [{ type: "text", text: "New news" }], at: NOW - HOUR, steps: [], error: null, scheduled: false },
    ];
    const text = recentPosts(rows, NOW, "RyanBot");
    expect(text).toContain("New news");
    expect(text).not.toContain("Old news");
    expect(text).not.toContain("Thanks");
  });

  it("should pass on nothing when Ryan's last message came after every post", () => {
    const rows = [
      { id: 1, conversationId: 1, role: "assistant" as const, content: [{ type: "text", text: "Reminder" }], at: NOW, steps: [], error: null, scheduled: true },
      { id: 2, conversationId: 1, role: "user" as const, content: [{ type: "text", text: "Ok" }], at: NOW, steps: [], error: null, scheduled: false },
      { id: 3, conversationId: 1, role: "assistant" as const, content: [{ type: "text", text: "Noted" }], at: NOW, steps: [], error: null, scheduled: false },
      { id: 4, conversationId: 1, role: "user" as const, content: [{ type: "text", text: "Next" }], at: NOW, steps: [], error: null, scheduled: false },
    ];
    expect(postedSince(rows, 4, "RyanBot")).toBe("");
  });
});
