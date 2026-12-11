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
import { parseAssistantText } from "../../src/renderer/assistantText";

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

  it("should read a nudge sent mid-reply, mark it read, and answer it in the same reply", async () => {
    const store = new Store(":memory:");
    const assistant = new AssistantStore(store.db);
    const dir = mkdtempSync(join(homedir(), ".ryanbot-live-"));
    const opus = new ClaudeCode("opus");
    const mcp = new McpServer(TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema })));
    const answered = new Set<number>();
    let bot: RyanBot;
    bot = new RyanBot({
      store: assistant,
      agent: new ClaudeAgent(macAgentDeps(() => opus.launch(), () => opus.forgetLogin())),
      mcp,
      workspace: new Workspace(dir),
      tools: {
        todos: new TodoStore(store.db),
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
      onChange: (conversationId) => {
        for (const card of assistant.listApprovals(conversationId)) {
          if (card.kind === "permission" && card.state === "waiting" && !answered.has(card.id)) {
            answered.add(card.id);
            setTimeout(() => void bot.approve(card.id, null), 50);
          }
        }
      },
      name: () => "RyanBot",
      now: () => Date.now(),
    });
    try {
      const first = bot.send(null, "Run `sleep 8` with the Bash tool, then tell me today's date in one line.");
      await new Promise((resolve) => setTimeout(resolve, 4_000));
      bot.send(first.conversationId, "Also: what is 17 + 25? Answer that too.");
      const nudge = () => bot.thread(first.conversationId)!.turns.find((turn) => turn.text.startsWith("Also: what is 17"));
      expect(nudge()?.nudge).toBe("waiting");
      const reply = await first.done;
      console.log("NUDGE REPLY:", reply);
      expect(reply.error).toBeNull();
      expect(nudge()?.nudge).toBe("read");
      expect(reply.text).toContain("42");
    } finally {
      mcp.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);

  it("should hear a reaction, never show NO_REPLY, answer a 👎, and react back with its tool", async () => {
    const store = new Store(":memory:");
    const assistant = new AssistantStore(store.db);
    const dir = mkdtempSync(join(homedir(), ".ryanbot-live-"));
    const opus = new ClaudeCode("opus");
    const mcp = new McpServer(TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema })));
    const bot = new RyanBot({
      store: assistant,
      agent: new ClaudeAgent(macAgentDeps(() => opus.launch(), () => opus.forgetLogin())),
      mcp,
      workspace: new Workspace(dir),
      tools: {
        todos: new TodoStore(store.db),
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
    /** Waits until RyanBot has finished answering. */
    const settled = async (id: number) => {
      const until = Date.now() + 300_000;
      while (bot.thread(id)!.busy && Date.now() < until) {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    };
    try {
      const first = bot.send(null, "Tell me a one-line joke about rabbits. Only the joke.");
      await first.done;
      const id = first.conversationId;
      const joke = bot.thread(id)!.turns.filter((turn) => turn.role === "assistant").at(-1)!;

      bot.react(id, joke.id, "😂");
      await settled(id);
      const afterLaugh = bot.thread(id)!.turns;
      console.log("AFTER 😂:", afterLaugh.map((turn) => `${turn.role}: ${turn.text} [${turn.reaction}]`));

      bot.react(id, joke.id, "👎");
      await settled(id);
      const afterDown = bot.thread(id)!.turns;
      console.log("AFTER 👎:", afterDown.map((turn) => `${turn.role}: ${turn.text} [${turn.reaction}]`));

      await bot.send(id, "React to this message with a 👍 using your reaction tool. Don't write anything else.").done;
      const afterAsk = bot.thread(id)!.turns;
      console.log("AFTER ASK:", afterAsk.map((turn) => `${turn.role}: ${turn.text} [${turn.reaction}]`));

      expect(afterDown.find((turn) => turn.id === joke.id)?.reaction).toBe("👎");
      expect([...afterLaugh, ...afterDown, ...afterAsk].some((turn) => turn.text.includes("NO_REPLY"))).toBe(false);
      expect(afterDown.filter((turn) => turn.role === "assistant").length).toBeGreaterThan(afterLaugh.filter((turn) => turn.role === "assistant").length);
      expect(afterAsk.filter((turn) => turn.role === "user").at(-1)?.reaction).toBe("👍");

      // Unprompted: nothing asks for a reaction, yet one should land, and the tag should never show as text.
      await bot.send(id, "My dog Biscuit finally learned to roll over today! Anyway, what's 12 times 12?").done;
      const afterDog = bot.thread(id)!.turns;
      console.log("AFTER DOG:", afterDog.slice(-2).map((turn) => `${turn.role}: ${turn.text} [${turn.reaction}]`));
      expect(afterDog.filter((turn) => turn.role === "user").at(-1)?.reaction).toBeTruthy();
      expect(afterDog.some((turn) => turn.text.includes("<react"))).toBe(false);
    } finally {
      mcp.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 900_000);

  it("should answer a diagram request with a closed mermaid block and code with a fenced language, never ASCII boxes", async () => {
    const store = new Store(":memory:");
    const assistant = new AssistantStore(store.db);
    const dir = mkdtempSync(join(homedir(), ".ryanbot-live-"));
    const opus = new ClaudeCode("opus");
    const mcp = new McpServer(TOOLS.map((tool) => ({ name: tool.name, description: tool.description, inputSchema: tool.input_schema })));
    const bot = new RyanBot({
      store: assistant,
      agent: new ClaudeAgent(macAgentDeps(() => opus.launch(), () => opus.forgetLogin())),
      mcp,
      workspace: new Workspace(dir),
      tools: {
        todos: new TodoStore(store.db),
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
      // Worded like Ryan's 12/11 message, which sent RyanBot off to the Mermaid Chart connector and PNG files. Names
      // neither Mermaid nor code fences: the system prompt has to bring them in.
      const sent = bot.send(
        null,
        "I've upgraded you with new tools. Can you draw me a diagram of how a pull request goes from a branch to being merged, and show me a small TypeScript function that checks whether a PR is ready to merge?",
      );
      const reply = await sent.done;
      const toolsUsed = assistant
        .listMessages(sent.conversationId)
        .flatMap((row) => row.content)
        .filter((block) => block.type === "tool_use")
        .map((block) => String(block.name));
      console.log("DIAGRAM REPLY:", toolsUsed, reply.text);
      expect(toolsUsed.filter((name) => /mermaid|Bash|Write/i.test(name))).toEqual([]);
      const blocks = parseAssistantText(reply.text);
      expect(reply.error).toBeNull();
      expect(blocks.some((block) => block.kind === "code" && block.lang === "mermaid" && !block.open)).toBe(true);
      expect(blocks.some((block) => block.kind === "code" && ["ts", "typescript"].includes(block.lang))).toBe(true);
      expect(/[┌┐└┘│─]|\+--/.test(reply.text)).toBe(false);
      expect(/!\[[^\]]*\]\(|\.png\b/i.test(reply.text)).toBe(false);
    } finally {
      mcp.close();
      store.close();
      rmSync(dir, { recursive: true, force: true });
    }
  }, 600_000);
});
