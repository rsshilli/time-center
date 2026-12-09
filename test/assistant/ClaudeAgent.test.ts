import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readFileSync, statSync } from "node:fs";
import { PassThrough } from "node:stream";
import { describe, expect, it, vi } from "vitest";
import { type AgentEvent, type AgentRequest, ClaudeAgent, type Nudge, agentArgs, agentEnv, localServers, parseLine } from "../../src/main/assistant/ClaudeAgent";

/** A fake claude process: lines written to stdout as the test says, stdin captured. */
function fakeChild() {
  const child = new EventEmitter() as EventEmitter & { stdout: PassThrough; stderr: PassThrough; stdin: PassThrough; kill: ReturnType<typeof vi.fn> };
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.stdin = new PassThrough();
  child.kill = vi.fn(() => {
    child.stdout.end();
    setImmediate(() => child.emit("close", null, "SIGTERM"));
    return true;
  });
  let input = "";
  child.stdin.on("data", (chunk: Buffer) => (input += chunk.toString()));
  return {
    child,
    input: () => input,
    print: (...events: object[]) => {
      for (const event of events) {
        child.stdout.write(`${JSON.stringify(event)}\n`);
      }
    },
    exit: (code = 0) => {
      child.stdout.end();
      setImmediate(() => child.emit("close", code, null));
    },
  };
}

/** A request with everything filled in. */
function request(extra: Partial<AgentRequest> = {}): AgentRequest {
  return {
    system: "You are RyanBot.",
    content: [{ type: "text", text: "Hi" }],
    resume: null,
    cwd: "/Users/test/RyanBot",
    mcpServers: { timecenter: { type: "http", url: "http://127.0.0.1:1/mcp" } },
    allowedTools: ["Read", "Grep"],
    disallowedTools: ["AskUserQuestion"],
    signal: new AbortController().signal,
    onEvent: () => {},
    ...extra,
  };
}

describe("ClaudeAgent", () => {
  it("should send the message in, pass events along as they come, and return the result", async () => {
    const fake = fakeChild();
    const spawn = vi.fn(() => fake.child as unknown as ChildProcessWithoutNullStreams);
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/Users/test/.claude" }),
      forgetLogin: vi.fn(),
      spawn,
      nodeBin: () => "/node/bin",
    });
    const events: AgentEvent[] = [];
    const running = agent.run(request({ onEvent: (event) => events.push(event) }));
    await vi.waitFor(() => expect(spawn).toHaveBeenCalled());
    fake.print(
      { type: "system", subtype: "init", session_id: "s9", tools: ["Bash"] },
      { type: "assistant", message: { content: [{ type: "thinking", thinking: "hm" }, { type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "Bash", input: {} }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } },
      { type: "result", subtype: "success", is_error: false, result: "Done.", total_cost_usd: 0.2 },
    );
    fake.exit();

    await expect(running).resolves.toEqual({ sessionId: "s9", isError: false, text: "Done.", costUsd: 0.2 });
    expect(events.map((event) => event.type)).toEqual(["init", "assistant", "tool_results"]);
    expect(events[1]).toEqual({ type: "assistant", content: [{ type: "text", text: "Looking." }, { type: "tool_use", id: "t1", name: "Bash", input: {} }] });
    expect(JSON.parse(fake.input())).toMatchObject({ type: "user", message: { role: "user", content: [{ type: "text", text: "Hi" }] } });
    expect(JSON.parse(fake.input()).uuid).toMatch(/^[0-9a-f-]{36}$/);
    expect(fake.child.stdin.writableEnded).toBe(true);
    const [program, , options] = spawn.mock.calls[0] as unknown as [string, string[], { env: Record<string, string>; cwd: string }];
    expect(program).toBe("/bin/claude");
    expect(options.cwd).toBe("/Users/test/RyanBot");
    expect(options.env.CLAUDE_CONFIG_DIR).toBe("/Users/test/.claude");
    expect(options.env.PATH.endsWith(":/node/bin")).toBe(true);
  });

  it("should take nudges while it works, report each one read, and keep going until no nudge is unread", async () => {
    const fake = fakeChild();
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin: vi.fn(),
      spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    });
    const events: AgentEvent[] = [];
    const inbox: Array<Nudge | null> = [];
    const running = agent.run(request({ uuid: "first", onEvent: (event) => events.push(event), onInbox: (nudge) => inbox.push(nudge) }));
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    expect(inbox[0]?.([{ type: "text", text: "Also this" }], "n1")).toBe(true);
    fake.print(
      { type: "user", isReplay: true, uuid: "first", message: { content: [{ type: "text", text: "Hi" }] } },
      { type: "result", subtype: "success", is_error: false, result: "First answer.", session_id: "s1" },
    );
    await new Promise((resolve) => setImmediate(resolve));
    // The nudge isn't read yet, so the run stays open for it.
    expect(fake.child.stdin.writableEnded).toBe(false);
    expect(inbox).toHaveLength(1);
    fake.print(
      { type: "user", isReplay: true, uuid: "n1", message: { content: [{ type: "text", text: "Also this" }] } },
      { type: "result", subtype: "success", is_error: false, result: "Both answered.", session_id: "s1" },
    );
    await vi.waitFor(() => expect(inbox).toHaveLength(2));
    expect(inbox[1]).toBeNull();
    expect(fake.child.stdin.writableEnded).toBe(true);
    expect(inbox[0]?.([{ type: "text", text: "Too late" }], "n2")).toBe(false);
    fake.exit();

    await expect(running).resolves.toMatchObject({ text: "Both answered.", sessionId: "s1" });
    expect(events).toEqual([
      { type: "considered", uuid: "first" },
      { type: "considered", uuid: "n1" },
    ]);
    const lines = fake.input().trim().split("\n").map((line) => JSON.parse(line) as { uuid: string });
    expect(lines.map((line) => line.uuid)).toEqual(["first", "n1"]);
  });

  it("should stop taking nudges once Claude Code has quit", async () => {
    const fake = fakeChild();
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin: vi.fn(),
      spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    });
    const inbox: Array<Nudge | null> = [];
    const running = agent.run(request({ onInbox: (nudge) => inbox.push(nudge) }));
    await vi.waitFor(() => expect(inbox).toHaveLength(1));
    fake.exit(1);

    await expect(running).rejects.toThrow("ended without answering");
    expect(inbox[1]).toBeNull();
    expect(inbox[0]?.([{ type: "text", text: "Hello?" }], "n1")).toBe(false);
  });

  it("should kill Claude Code on Stop and say it stopped", async () => {
    const fake = fakeChild();
    const stop = new AbortController();
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin: vi.fn(),
      spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    });
    const running = agent.run(request({ signal: stop.signal }));
    await vi.waitFor(() => expect(fake.input()).not.toBe(""));
    stop.abort();
    await expect(running).rejects.toThrow("Stopped.");
    expect(fake.child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("should fail with what Claude Code printed when it ends without a result, and forget a signed-out login", async () => {
    const fake = fakeChild();
    const forgetLogin = vi.fn();
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin,
      spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    });
    const crashed = agent.run(request());
    await vi.waitFor(() => expect(fake.input()).not.toBe(""));
    fake.child.stderr.write("Error: No conversation found with session ID: abc\n");
    fake.exit(1);
    await expect(crashed).rejects.toThrow(/No conversation found/);

    const next = fakeChild();
    const signedOut = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin,
      spawn: () => next.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    }).run(request());
    await vi.waitFor(() => expect(next.input()).not.toBe(""));
    next.print({ type: "result", subtype: "success", is_error: true, result: "Not logged in · Please run /login" });
    next.exit(1);
    await expect(signedOut).resolves.toMatchObject({ isError: true });
    expect(forgetLogin).toHaveBeenCalledTimes(1);
  });
});

describe("agentArgs", () => {
  it("should run the model the chat picked", () => {
    const args = agentArgs(request({ model: "haiku" }), "/tmp/ryanbot-mcp-x/mcp.json");
    expect(args[args.indexOf("--model") + 1]).toBe("haiku");
  });

  it("should run Opus in streamed JSON with Time Center's permission check, the tool lists and the session", () => {
    const args = agentArgs(request({ resume: "s1" }), "/tmp/ryanbot-mcp-x/mcp.json");
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(after("--model")).toBe("opus");
    expect(after("--setting-sources")).toBe("");
    expect(after("--permission-prompt-tool")).toBe("mcp__timecenter__approve");
    expect(after("--allowedTools")).toBe("Read,Grep");
    expect(after("--disallowedTools")).toBe("AskUserQuestion");
    expect(after("--resume")).toBe("s1");
    expect(after("--mcp-config")).toBe("/tmp/ryanbot-mcp-x/mcp.json");
    expect(args).not.toContain("--strict-mcp-config");
    expect(args).toContain("--chrome");
    expect(agentArgs(request(), "/x")).not.toContain("--resume");
  });
});

describe("ClaudeAgent hardening", () => {
  it("should keep the tool key off the command line, in a file only you can read that's deleted afterwards", async () => {
    const fake = fakeChild();
    let configPath = "";
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin: vi.fn(),
      spawn: (_program, args) => {
        configPath = args[args.indexOf("--mcp-config") + 1];
        return fake.child as unknown as ChildProcessWithoutNullStreams;
      },
      nodeBin: () => null,
    });
    const running = agent.run(request({ mcpServers: { timecenter: { type: "http", headers: { Authorization: "Bearer secret-key" } } } }));
    await vi.waitFor(() => expect(fake.input()).not.toBe(""));
    expect(configPath).not.toContain("secret-key");
    expect(JSON.parse(readFileSync(configPath, "utf8"))).toEqual({ mcpServers: { timecenter: { type: "http", headers: { Authorization: "Bearer secret-key" } } } });
    expect(statSync(configPath).mode & 0o077).toBe(0);
    fake.print({ type: "result", subtype: "success", is_error: false, result: "Done." });
    fake.exit();
    await running;
    expect(existsSync(configPath)).toBe(false);
  });

  it("should not start Claude Code when Stop came first", async () => {
    const spawn = vi.fn();
    const stop = new AbortController();
    stop.abort();
    const agent = new ClaudeAgent({ launch: async () => ({ binary: "/bin/claude", folder: "/f" }), forgetLogin: vi.fn(), spawn, nodeBin: () => null });
    await expect(agent.run(request({ signal: stop.signal }))).rejects.toThrow("Stopped.");
    expect(spawn).not.toHaveBeenCalled();
  });

  it("should keep the result when Claude Code hangs after giving it, stopping it a few seconds later", async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeChild();
      const agent = new ClaudeAgent({
        launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
        forgetLogin: vi.fn(),
        spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
        nodeBin: () => null,
      });
      const running = agent.run(request());
      await vi.waitFor(() => expect(fake.input()).not.toBe(""));
      fake.print({ type: "result", subtype: "success", is_error: false, result: "Done." });
      await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(1));
      expect(fake.child.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(fake.child.kill).toHaveBeenCalledWith("SIGTERM");
      vi.useRealTimers();
      await expect(running).resolves.toMatchObject({ isError: false, text: "Done." });
    } finally {
      vi.useRealTimers();
    }
  });

  it("should still recognise a lost session when Claude Code printed a lot after saying so", async () => {
    const fake = fakeChild();
    const agent = new ClaudeAgent({
      launch: async () => ({ binary: "/bin/claude", folder: "/f" }),
      forgetLogin: vi.fn(),
      spawn: () => fake.child as unknown as ChildProcessWithoutNullStreams,
      nodeBin: () => null,
    });
    const crashed = agent.run(request());
    await vi.waitFor(() => expect(fake.input()).not.toBe(""));
    fake.child.stderr.write("Error: No conversation found with session ID: abc\n");
    fake.child.stderr.write(`${"stack line\n".repeat(1_000)}`);
    fake.exit(1);
    await expect(crashed).rejects.toThrow(/No conversation found/);
  });
});

describe("localServers", () => {
  it("should add the Playwright browser only when npx is there", () => {
    expect(localServers(null)).toEqual({});
    expect(localServers("/node/bin")).toEqual({ playwright: { type: "stdio", command: "/node/bin/npx", args: ["-y", "@playwright/mcp@latest"] } });
  });
});

describe("agentEnv", () => {
  it("should add node to the PATH and a long MCP timeout", () => {
    const env = agentEnv({ PATH: "/usr/bin", HOME: "/h" }, "/node/bin");
    expect(env.PATH).toBe("/usr/bin:/node/bin");
    expect(Number(env.MCP_TOOL_TIMEOUT)).toBeGreaterThanOrEqual(30 * 60_000);
    expect(agentEnv({ PATH: "/usr/bin" }, null).PATH).toBe("/usr/bin");
  });
});

describe("parseLine", () => {
  it("should skip a helper agent's messages and anything that isn't JSON", () => {
    expect(parseLine("not json")).toBeNull();
    expect(parseLine(JSON.stringify({ type: "assistant", parent_tool_use_id: "t1", message: { content: [{ type: "text", text: "inner" }] } }))).toBeNull();
    expect(parseLine(JSON.stringify({ type: "result", subtype: "error_max_turns", is_error: false }))).toMatchObject({ result: { isError: true, text: "error_max_turns" } });
  });

  it("should read a replayed message as considered, and a tool result as tool_results", () => {
    expect(parseLine(JSON.stringify({ type: "user", isReplay: true, uuid: "n1", message: { content: [{ type: "text", text: "Also" }] } }))).toEqual({ type: "considered", uuid: "n1" });
    expect(parseLine(JSON.stringify({ type: "user", uuid: "x", message: { content: [{ type: "tool_result", tool_use_id: "t1", content: "ok" }] } }))).toMatchObject({ type: "tool_results" });
  });
});
