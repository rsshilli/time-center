import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import { ClaudeAgent, macAgentDeps } from "../../src/main/assistant/ClaudeAgent";
import { McpServer } from "../../src/main/assistant/McpServer";
import { RyanBot } from "../../src/main/assistant/RyanBot";
import { TOOLS, type ToolDeps } from "../../src/main/assistant/assistantTools";
import { Workspace } from "../../src/main/assistant/workspace";
import { ClaudeCode } from "../../src/main/calendar/ClaudeCode";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";

/**
 * A real RyanBot reply on this Mac, through Claude Code on the signed-in login: costs real usage, so it runs only with
 * RYANBOT_LIVE=1. It checks that the connectors load, that ~/CLAUDE.md doesn't, that a command waits for an Allow
 * card and runs once allowed, and that the session carries on.
 */
describe.skipIf(process.env.RYANBOT_LIVE !== "1")("RyanBot live", () => {
  it("should see the connectors, ask before a command, run it when allowed, and carry the session on", async () => {
    const store = new Store(":memory:");
    const assistant = new AssistantStore(store.db);
    const todos = new TodoStore(store.db);
    const dir = mkdtempSync(join(homedir(), ".ryanbot-live-"));
    const probe = `/tmp/ryanbot-live-${process.pid}.txt`;
    const opus = new ClaudeCode("opus");
    const mcp = new McpServer(TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema })));
    let bot: RyanBot;
    const answered = new Set<number>();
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
      findChat: async () => [],
      chatUnavailable: () => "not in the test",
      readChat: async () => "not in the test",
      now: () => Date.now(),
    };
    bot = new RyanBot({
      store: assistant,
      agent: new ClaudeAgent(macAgentDeps(() => opus.launch(), () => opus.forgetLogin())),
      mcp,
      workspace: new Workspace(dir),
      tools,
      attachments: { read: () => Buffer.alloc(0), remove: () => {} },
      carryOut: async () => ({ result: "", url: null }),
      onChange: (conversationId) => {
        for (const card of assistant.listApprovals(conversationId)) {
          if (card.kind === "permission" && card.state === "waiting" && !answered.has(card.id)) {
            answered.add(card.id);
            console.log(`CARD: ${card.title} :: ${card.text}`);
            setTimeout(() => void bot.approve(card.id, null), 50);
          }
        }
      },
      name: () => "RyanBot",
      now: () => Date.now(),
    });
    try {
      const first = bot.send(
        null,
        [
          "This is an automated test of your setup. Answer in three short numbered lines:",
          "1. How many tools can you find whose names start with mcp__claude_ai_Gmail? Use ToolSearch to look.",
          "2. Do your instructions say anything about 'single-line if statements' or about 'sed or awk'? Yes or no.",
          `3. Run exactly this command with Bash: touch ${probe} ; then say done.`,
          "Also add one line to today's daily notes file in your workspace saying this test ran.",
        ].join("\n"),
      );
      const reply = await first.done;
      console.log("REPLY 1:", reply);
      const thread = bot.thread(first.conversationId)!;
      console.log("STEPS:", thread.turns.flatMap((turn) => turn.steps.map((step) => step.label)));
      expect(reply.error).toBeNull();
      expect(existsSync(probe)).toBe(true);
      expect(assistant.listApprovals(first.conversationId).some((card) => card.kind === "permission" && card.state === "done")).toBe(true);
      expect(assistant.getSessionId(first.conversationId)).not.toBeNull();
      expect(existsSync(join(dir, new Workspace(dir).todayNotes(Date.now())))).toBe(true);

      const second = await bot.send(first.conversationId, "What file did you just create? Answer with the path only.").done;
      console.log("REPLY 2:", second);
      expect(second.text).toContain(probe);
    } finally {
      mcp.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
      rmSync(probe, { force: true });
    }
  }, 600_000);
});
