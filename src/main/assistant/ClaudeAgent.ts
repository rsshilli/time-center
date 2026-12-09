import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { childEnv } from "../calendar/ClaudeCode";
import type { ContentBlock } from "./AssistantStore";
import { APPROVE_TOOL, SERVER_NAME } from "./McpServer";

/** How long one reply may run, approvals included, before Claude Code is stopped. */
export const AGENT_TIMEOUT_MS = 2 * 60 * 60_000;

/** The most tool rounds one reply may take. */
export const MAX_AGENT_TURNS = 60;

/** How long Claude Code may take to quit once it has given its result, before it is stopped. */
const AFTER_RESULT_MS = 5_000;

/** How long Claude Code waits for one MCP tool call: long, because the approve tool waits for you. */
const MCP_TOOL_TIMEOUT_MS = 60 * 60_000;

/** One thing that happened while Claude Code answered. */
export type AgentEvent =
  | { type: "init"; sessionId: string; tools: string[] }
  /** Something Claude said or a tool it called, as Messages API blocks (text and tool_use). */
  | { type: "assistant"; content: ContentBlock[] }
  /** The results of tools it called, as tool_result blocks. */
  | { type: "tool_results"; content: ContentBlock[] }
  /** Claude has read one of the messages sent in (the first one or a nudge), named by the id it was sent with. */
  | { type: "considered"; uuid: string };

/** Sends one more message into a running reply; false once the run no longer takes any. */
export type Nudge = (content: ContentBlock[], uuid: string) => boolean;

/** One reply to write. */
export interface AgentRequest {
  /** Added to Claude Code's own instructions. */
  system: string;
  /** Your message, as Messages API blocks (text, image, document). */
  content: ContentBlock[];
  /** The Claude Code session to carry on, or null for a new one. */
  resume: string | null;
  /** The model, as `claude --model` takes it (an alias such as "opus"); Opus when left out. */
  model?: string;
  /** The folder Claude Code runs in. */
  cwd: string;
  /** MCP servers besides the ones Claude Code loads itself, by name. */
  mcpServers: Record<string, object>;
  /** Tools that run without asking. */
  allowedTools: string[];
  /** Tools that are never offered. */
  disallowedTools: string[];
  signal: AbortSignal;
  onEvent(event: AgentEvent): void;
  /** The id the message is sent with, which comes back in a considered event; a random one when left out. */
  uuid?: string;
  /** Given a way to nudge once the message is sent, and null once the run takes no more (it has finished). */
  onInbox?(nudge: Nudge | null): void;
}

/** How a reply ended. */
export interface AgentResult {
  sessionId: string | null;
  isError: boolean;
  /** The final words, or what went wrong. */
  text: string;
  costUsd: number | null;
}

/** What the runner needs, injected for tests. */
export interface ClaudeAgentDeps {
  /** The claude program and a signed-in login folder. */
  launch(): Promise<{ binary: string; folder: string }>;
  /** Called when a run says it's signed out, so the next run looks for a login again. */
  forgetLogin(): void;
  spawn(program: string, args: string[], options: { env: Record<string, string>; cwd: string }): ChildProcessWithoutNullStreams;
  /** The folder holding node and npx, for MCP servers started with npx, or null. */
  nodeBin(): string | null;
}

/**
 * Runs RyanBot's replies as Claude Code agents on your Mac: Claude Code's own tools (shell, files, web), your claude.ai
 * connectors (Gmail, Calendar, Drive, Jira…), a Playwright browser and Time Center's tools. Anything that needs
 * permission goes to Time Center's approve tool, which decides or shows you a card. Each reply is one
 * `claude -p` run in streamed JSON; its events come back as they happen.
 */
export class ClaudeAgent {
  /** @param deps The login, how to start a program, and where node is. */
  constructor(private readonly deps: ClaudeAgentDeps) {}

  /**
   * Writes one reply.
   * @param request The message, session and tools.
   * @returns How it ended. Rejects when Claude Code couldn't run, was stopped, or ended without a result.
   */
  async run(request: AgentRequest): Promise<AgentResult> {
    throwIfStopped(request.signal);
    const { binary, folder } = await this.deps.launch();
    throwIfStopped(request.signal);
    const nodeBin = this.deps.nodeBin();
    const config = writeMcpConfig({ ...localServers(nodeBin), ...request.mcpServers });
    try {
      const env = agentEnv(childEnv(folder), nodeBin);
      const child = this.deps.spawn(binary, agentArgs(request, config.path), { env, cwd: request.cwd });
      const result = await collect(child, request);
      if (result.isError && /not logged in|\/login/i.test(result.text)) {
        this.deps.forgetLogin();
      }
      return result;
    } finally {
      config.remove();
    }
  }
}

/**
 * @param signal The reply's stop signal.
 */
function throwIfStopped(signal: AbortSignal): void {
  if (signal.aborted) {
    throw new Error("Stopped.");
  }
}

/**
 * Writes the MCP servers to a file only you can read, so Time Center's tool key isn't on the command line where any
 * program can see it with `ps`.
 * @param servers Every MCP server to add.
 * @returns The file's path, and a way to delete it once the run ends.
 */
export function writeMcpConfig(servers: Record<string, object>): { path: string; remove(): void } {
  const dir = mkdtempSync(join(tmpdir(), "ryanbot-mcp-"));
  const path = join(dir, "mcp.json");
  writeFileSync(path, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
  return { path, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * The command line for one reply.
 * @param request The reply's settings.
 * @param mcpConfigPath The file listing every MCP server to add.
 * @returns The arguments.
 */
export function agentArgs(request: AgentRequest, mcpConfigPath: string): string[] {
  return [
    "-p",
    "--model",
    request.model ?? "opus",
    "--output-format",
    "stream-json",
    "--verbose",
    "--input-format",
    "stream-json",
    // Each message sent in comes back once Claude has read it, which is how a nudge shows as read.
    "--replay-user-messages",
    // No settings files: no hooks, plugins or project instructions; the claude.ai connectors still load.
    "--setting-sources",
    "",
    "--append-system-prompt",
    request.system,
    "--mcp-config",
    mcpConfigPath,
    "--permission-prompt-tool",
    `mcp__${SERVER_NAME}__${APPROVE_TOOL}`,
    "--allowedTools",
    request.allowedTools.join(","),
    "--disallowedTools",
    request.disallowedTools.join(","),
    "--add-dir",
    homedir(),
    // Claude in Chrome: drives Ryan's own logged-in Chrome through the extension (mcp__claude-in-chrome__*).
    "--chrome",
    "--max-turns",
    String(MAX_AGENT_TURNS),
    ...(request.resume ? ["--resume", request.resume] : []),
  ];
}

/**
 * The MCP servers Time Center starts for RyanBot besides its own: a Playwright browser, when npx is there.
 * @param nodeBin The folder holding npx, or null.
 * @returns The servers.
 */
export function localServers(nodeBin: string | null): Record<string, object> {
  if (!nodeBin) {
    return {};
  }
  return { playwright: { type: "stdio", command: join(nodeBin, "npx"), args: ["-y", "@playwright/mcp@latest"] } };
}

/**
 * The environment for an agent run: the login's, plus node on the PATH for npx servers, a shell and language for
 * commands, and a long MCP timeout so a card can wait for you.
 * @param base The login's environment.
 * @param nodeBin The folder holding node, or null.
 * @returns The variables.
 */
export function agentEnv(base: Record<string, string>, nodeBin: string | null): Record<string, string> {
  return {
    ...base,
    PATH: nodeBin ? `${base.PATH}:${nodeBin}` : base.PATH,
    SHELL: process.env.SHELL ?? "/bin/zsh",
    LANG: process.env.LANG ?? "en_US.UTF-8",
    MCP_TOOL_TIMEOUT: String(MCP_TOOL_TIMEOUT_MS),
  };
}

/**
 * Sends the message in, reads the events out, and settles when Claude Code ends. Its input stays open while it works,
 * so nudges can be sent in: one sent mid-reply is read after the current step, and one that arrives as it finishes
 * starts another round in the same run. The input is closed at a result with no nudge left unread; Claude Code then
 * gets a few seconds to quit before it's stopped, and the last result counts.
 * @param child The running claude.
 * @param request The message, the stop signal and where events go.
 * @returns The result.
 */
function collect(child: ChildProcessWithoutNullStreams, request: AgentRequest): Promise<AgentResult> {
  return new Promise((resolve, reject) => {
    let result: AgentResult | null = null;
    let sessionId: string | null = null;
    let stderr = "";
    let sessionLost = false;
    let failure: Error | null = null;
    let timedOut = false;
    let afterResult: NodeJS.Timeout | null = null;
    let open = true;
    /** Nudges sent in that Claude hasn't read yet. */
    const unread = new Set<string>();
    const stop = () => child.kill("SIGTERM");
    const close = () => {
      if (!open) {
        return;
      }
      open = false;
      request.onInbox?.(null);
      child.stdin.end();
    };
    const nudge: Nudge = (content, uuid) => {
      if (!open || child.stdin.destroyed) {
        return false;
      }
      unread.add(uuid);
      child.stdin.write(userLine(content, uuid));
      return true;
    };
    const timer = setTimeout(() => {
      timedOut = true;
      stop();
    }, AGENT_TIMEOUT_MS);
    request.signal.addEventListener("abort", stop, { once: true });
    if (request.signal.aborted) {
      stop();
    }
    createInterface({ input: child.stdout }).on("line", (line) => {
      const event = parseLine(line);
      if (!event) {
        return;
      }
      if (event.type === "result") {
        result = { ...event.result, sessionId: event.result.sessionId ?? sessionId };
        if (unread.size === 0) {
          close();
          afterResult ??= setTimeout(stop, AFTER_RESULT_MS);
        }
        return;
      }
      if (event.type === "considered") {
        unread.delete(event.uuid);
      }
      if (event.type === "init") {
        sessionId = event.sessionId;
      }
      try {
        request.onEvent(event);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
        stop();
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      const joined = stderr + chunk.toString();
      sessionLost ||= /no conversation found/i.test(joined);
      stderr = joined.slice(-4_000);
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start Claude Code: ${error.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (open) {
        open = false;
        request.onInbox?.(null);
      }
      if (afterResult) {
        clearTimeout(afterResult);
      }
      request.signal.removeEventListener("abort", stop);
      if (request.signal.aborted) {
        reject(new Error("Stopped."));
      } else if (failure) {
        reject(failure);
      } else if (result) {
        resolve(result);
      } else if (timedOut) {
        reject(new Error("RyanBot took too long and was stopped."));
      } else {
        const lost = sessionLost ? "No conversation found for that session. " : "";
        reject(new Error(`Claude Code ended without answering: ${lost}${stderr.trim().slice(-300) || `exit ${code}`}`));
      }
    });
    child.stdin.on("error", () => {
      // Claude Code quit before reading the message; close tells why.
    });
    child.stdin.write(userLine(request.content, request.uuid ?? randomUUID()));
    request.onInbox?.(nudge);
  });
}

/**
 * One message as Claude Code's streamed input reads it.
 * @param content The Messages API blocks.
 * @param uuid The id it comes back with once read.
 * @returns The line, newline included.
 */
export function userLine(content: ContentBlock[], uuid: string): string {
  return `${JSON.stringify({ type: "user", uuid, session_id: "", parent_tool_use_id: null, message: { role: "user", content } })}\n`;
}

/**
 * Reads one line of Claude Code's streamed output. Messages from a helper agent (inside a Task call) are skipped: the
 * Task call's own result says what it found.
 * @param line One line.
 * @returns The event, a result, or null for anything else.
 */
export function parseLine(line: string): AgentEvent | { type: "result"; result: AgentResult } | null {
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (event.parent_tool_use_id) {
    return null;
  }
  if (event.type === "system" && event.subtype === "init" && typeof event.session_id === "string") {
    return { type: "init", sessionId: event.session_id, tools: Array.isArray(event.tools) ? event.tools.map(String) : [] };
  }
  const message = (event.message ?? {}) as { content?: unknown };
  const blocks = Array.isArray(message.content) ? (message.content as ContentBlock[]) : [];
  if (event.type === "assistant") {
    const content = blocks.filter(
      (block) => (block.type === "text" && String(block.text ?? "").trim() !== "") || (block.type === "tool_use" && typeof block.id === "string"),
    );
    return content.length > 0 ? { type: "assistant", content } : null;
  }
  if (event.type === "user" && event.isReplay === true) {
    return typeof event.uuid === "string" ? { type: "considered", uuid: event.uuid } : null;
  }
  if (event.type === "user") {
    const content = blocks.filter((block) => block.type === "tool_result" && typeof block.tool_use_id === "string");
    return content.length > 0 ? { type: "tool_results", content } : null;
  }
  if (event.type === "result") {
    const text = typeof event.result === "string" ? event.result : Array.isArray(event.errors) ? event.errors.map(String).join(" ") : String(event.subtype ?? "");
    return {
      type: "result",
      result: {
        sessionId: typeof event.session_id === "string" ? event.session_id : null,
        isError: event.is_error === true || (typeof event.subtype === "string" && event.subtype.startsWith("error")),
        text,
        costUsd: typeof event.total_cost_usd === "number" ? event.total_cost_usd : null,
      },
    };
  }
  return null;
}

/**
 * The real Mac: starts programs, and finds the newest node installed with nvm (or Homebrew's) for npx servers.
 * @param launch Finds claude and a login (ClaudeCode.launch).
 * @param forgetLogin Forgets it (ClaudeCode.forgetLogin).
 * @returns The dependencies.
 */
export function macAgentDeps(launch: ClaudeAgentDeps["launch"], forgetLogin: () => void): ClaudeAgentDeps {
  return {
    launch,
    forgetLogin,
    spawn: (program, args, options) => spawn(program, args, { ...options, stdio: ["pipe", "pipe", "pipe"] }),
    nodeBin: () => findNodeBin(),
  };
}

/**
 * The newest nvm node folder with npx in it, else Homebrew's.
 * @returns The bin folder, or null.
 */
function findNodeBin(): string | null {
  const nvm = join(homedir(), ".nvm", "versions", "node");
  if (existsSync(nvm)) {
    const versions = readdirSync(nvm)
      .filter((name) => /^v\d+\.\d+\.\d+$/.test(name))
      .sort((a, b) => compareVersions(b, a));
    for (const version of versions) {
      const bin = join(nvm, version, "bin");
      if (existsSync(join(bin, "npx"))) {
        return bin;
      }
    }
  }
  return existsSync("/opt/homebrew/bin/npx") ? "/opt/homebrew/bin" : null;
}

/**
 * @param a A version, "v22.1.0".
 * @param b Another.
 * @returns Negative when a is older, positive when newer.
 */
function compareVersions(a: string, b: string): number {
  const left = a.slice(1).split(".").map(Number);
  const right = b.slice(1).split(".").map(Number);
  for (let at = 0; at < 3; at++) {
    if (left[at] !== right[at]) {
      return left[at] - right[at];
    }
  }
  return 0;
}
