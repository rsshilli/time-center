import { mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import { ClaudeAgent, macAgentDeps } from "../../src/main/assistant/ClaudeAgent";
import { McpServer } from "../../src/main/assistant/McpServer";
import { RyanBot } from "../../src/main/assistant/RyanBot";
import { TOOLS } from "../../src/main/assistant/assistantTools";
import { Workspace } from "../../src/main/assistant/workspace";
import { ClaudeCode } from "../../src/main/calendar/ClaudeCode";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";

/**
 * A real morning brief and hourly check-in on this Mac, through Claude Code on the signed-in login with the real
 * connectors (Gmail): costs real usage, so it runs only with RYANBOT_LIVE=1. A side chat with an unread reply must be
 * linked in the brief, the brief must post, and nothing it writes may show its tags.
 */
describe.skipIf(process.env.RYANBOT_LIVE !== "1")("RyanBot check-ins live", () => {
  it("should post a brief that links the side chat needing Ryan, then one updated post in its place when he hasn't looked", async () => {
    const store = new Store(":memory:");
    const assistant = new AssistantStore(store.db);
    const todos = new TodoStore(store.db);
    todos.addTodo({ markdown: "Send the Q4 invoice to Acme", section: "work", source: null }, Date.now());
    const dir = mkdtempSync(join(homedir(), ".ryanbot-live-"));
    const opus = new ClaudeCode("opus");
    const mcp = new McpServer(TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema })));
    const bot = new RyanBot({
      store: assistant,
      agent: new ClaudeAgent(macAgentDeps(() => opus.launch(), () => opus.forgetLogin())),
      mcp,
      workspace: new Workspace(dir),
      tools: {
        todos,
        tasks: assistant,
        workLog: async () => "<work_log/>",
        askCalls: async () => {
          throw new Error("not used");
        },
        meetings: () => [],
        sprintTickets: async () => ({ tickets: [], sprints: [], problem: null }),
        ticketMoves: async () => [],
        findChat: async () => [],
        chatUnavailable: () => "not in the test",
        readChat: async () => "not in the test",
        now: () => Date.now(),
      },
      attachments: { read: () => Buffer.alloc(0), remove: () => {} },
      carryOut: async () => ({ result: "", url: null }),
      onChange: () => {},
      name: () => "RyanBot",
      now: () => Date.now(),
    });
    try {
      const side = assistant.createConversation("Deck review for Thursday", Date.now() - 60_000);
      assistant.markSeen(side, Date.now() - 60_000);
      assistant.addMessage(side, "user", [{ type: "text", text: "Review my deck" }], Date.now() - 50_000);
      assistant.addMessage(side, "assistant", [{ type: "text", text: "I left three comments on slide 4." }], Date.now() - 40_000);

      const brief = await bot.checkIn("brief");
      const posts = bot.thread(brief.conversationId)!.turns;
      console.log("BRIEF:", brief, posts.map((turn) => turn.text));
      expect(brief.error).toBeNull();
      expect(brief.posted).toBe(true);
      expect(posts).toHaveLength(1);
      expect(posts[0].text).toContain(`(#/ryanbot/${side})`);
      expect(/<notify>|<react|NOTHING_NEW/.test(posts[0].text)).toBe(false);
      expect(assistant.listApprovals(brief.conversationId).filter((card) => card.state === "waiting")).toEqual([]);

      // He hasn't looked since, and one more chat needs him: the next check-in rewrites the brief into one full post.
      const extra = assistant.createConversation("Venue contract for the offsite", Date.now());
      assistant.markSeen(extra, Date.now() - 60_000);
      assistant.addMessage(extra, "assistant", [{ type: "text", text: "The venue needs the signed contract by 5 PM today." }], Date.now());
      const hourly = await bot.checkIn("hourly");
      console.log("HOURLY:", hourly, bot.thread(brief.conversationId)!.turns.map((turn) => turn.text));
      expect(hourly.error).toBeNull();
      expect(hourly.posted).toBe(true);
      const after = bot.thread(brief.conversationId)!.turns;
      expect(after).toHaveLength(1);
      expect(after[0].text).toContain(`(#/ryanbot/${side})`);
      expect(after[0].text).toContain(`(#/ryanbot/${extra})`);
    } finally {
      mcp.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);
});
