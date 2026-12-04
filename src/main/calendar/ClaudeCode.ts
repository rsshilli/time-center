import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import type { HaikuClient } from "./BedrockHaiku";

/** The models, by Claude Code's aliases for the latest of each. */
export type ClaudeModel = "haiku" | "sonnet" | "opus";

/** How long one answer may take before Claude Code is stopped. */
const ANSWER_TIMEOUT_MS = 10 * 60_000;

/** How long `claude auth status` may take. */
const STATUS_TIMEOUT_MS = 20_000;

/** Where Claude Code is usually installed; the app is opened from Finder, so the shell's PATH isn't there. */
const BINARY_PLACES = [".local/bin/claude", ".claude/local/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"];

/** One Claude Code run: its arguments, what goes in, and what came out. */
export interface ClaudeRun {
  (args: string[], input: string, env: Record<string, string>, options: { timeoutMs: number; signal?: AbortSignal }): Promise<string>;
}

/** What the client needs from the Mac, injected for tests. */
export interface ClaudeCodeDeps {
  run: ClaudeRun;
  /** Finds the claude program; null when it isn't installed. */
  findBinary(): string | null;
  /** The login folders to try, in order. */
  loginFolders(): string[];
}

/** A Messages API content block, as the app's features build them. */
type Block = { type: string; text?: string; name?: string; input?: unknown; content?: unknown; id?: string; tool_use_id?: string; source?: unknown };

/** A Messages API request, as the app's features build them. */
interface MessagesBody {
  system?: string | { type: string; text?: string }[];
  messages?: { role: string; content: string | Block[] }[];
  tools?: { name: string; description?: string; input_schema: object }[];
  tool_choice?: { type: string; name?: string };
}

/** The structured answer asked for when tools are on offer. */
const TOOL_ANSWER_SCHEMA = {
  type: "object",
  properties: {
    text: { type: "string", description: "Your words to the user; empty when you only call tools." },
    tool_calls: {
      type: "array",
      items: {
        type: "object",
        properties: { name: { type: "string" }, input: { type: "object" } },
        required: ["name", "input"],
      },
    },
  },
  required: ["text", "tool_calls"],
};

/**
 * Calls Claude through Claude Code on this Mac, so it runs on the claude.ai subscription Claude Code is signed in
 * to rather than an API account. It takes the same Messages API requests the app built for Bedrock and gives back
 * replies in the same shape, so every feature works unchanged: tools are offered through Claude Code's
 * structured output (a forced tool becomes the answer's schema; a choice of tools becomes "text plus tool calls").
 * Claude Code runs with its own tools, settings, plugins and MCP servers switched off, in an empty folder.
 */
export class ClaudeCode implements HaikuClient {
  private login: Promise<string> | null = null;
  private source: string | null = null;
  private calls = 0;

  /**
   * @param model Which model answers.
   * @param deps How to run Claude Code; the real Mac by default.
   */
  constructor(
    private readonly model: ClaudeModel,
    private readonly deps: ClaudeCodeDeps = macDeps(),
  ) {}

  /**
   * Sends a Messages API request and returns a Messages API reply.
   * @param body The request.
   * @param options signal stops the run (RyanBot's Stop button).
   * @returns The reply: content blocks and a stop reason.
   */
  async invoke(body: object, options: { signal?: AbortSignal } = {}): Promise<unknown> {
    const request = body as MessagesBody;
    const { binary, folder } = await this.launch();
    const forced = forcedTool(request);
    const schema = forced ? forced.input_schema : request.tools?.length ? TOOL_ANSWER_SCHEMA : null;
    // Pictures and PDFs can only go in as Claude Code's streamed input, one JSON message per line.
    const stream = hasMedia(request);
    const args = buildArgs(this.model, systemText(request), schema, stream);
    const input = stream ? `${JSON.stringify({ type: "user", message: { role: "user", content: toContent(request) } })}\n` : toPrompt(request);
    const printed = await this.deps.run([binary, ...args], input, childEnv(folder), {
      timeoutMs: ANSWER_TIMEOUT_MS,
      signal: options.signal,
    });
    const output = stream ? resultLine(printed) : printed;
    try {
      return fromResult(output, request, () => `toolu_cc_${Date.now().toString(36)}_${++this.calls}`);
    } catch (error) {
      if (error instanceof Error && /not logged in|\/login/i.test(error.message)) {
        this.login = null;
      }
      throw error;
    }
  }

  /**
   * Finds the claude program and a signed-in login folder, for a run started elsewhere (RyanBot's agent).
   * @returns The program and the login folder.
   */
  async launch(): Promise<{ binary: string; folder: string }> {
    const binary = this.deps.findBinary();
    if (!binary) {
      throw new Error("Claude Code isn't installed on this Mac. Install it from claude.com/claude-code and sign in, then try again.");
    }
    const folder = await (this.login ??= this.findLogin(binary));
    return { binary, folder };
  }

  /** Forgets the login found, after a run says it's signed out, so the next run looks again. */
  forgetLogin(): void {
    this.login = null;
  }

  /** @returns Which login answers, for Settings. */
  describe(): string | null {
    return this.source;
  }

  /**
   * Finds a login folder Claude Code is signed in to.
   * @param binary The claude program.
   * @returns The folder.
   */
  private async findLogin(binary: string): Promise<string> {
    for (const folder of this.deps.loginFolders()) {
      try {
        const status = JSON.parse(await this.deps.run([binary, "auth", "status"], "", childEnv(folder), { timeoutMs: STATUS_TIMEOUT_MS })) as {
          loggedIn?: boolean;
          authMethod?: string;
          subscriptionType?: string;
        };
        if (status.loggedIn) {
          this.source = `your Claude ${status.subscriptionType ?? ""} subscription, through Claude Code`.replace("  ", " ");
          return folder;
        }
      } catch {
        // Not a usable folder; try the next.
      }
    }
    this.login = null;
    throw new Error("Claude Code isn't signed in. Open Terminal, run `claude`, and sign in with your Claude account, then try again.");
  }
}

/**
 * The command line for one answer.
 * @param model Which model.
 * @param system The system prompt, with the tool instructions added.
 * @param schema The structured answer's shape, or null for plain text.
 * @param stream Whether the input is streamed JSON (needed for pictures and PDFs), which also streams the output.
 * @returns The arguments.
 */
export function buildArgs(model: ClaudeModel, system: string, schema: object | null, stream = false): string[] {
  return [
    "-p",
    "--model",
    model,
    "--system-prompt",
    system || "You are a helpful assistant.",
    "--tools",
    "",
    "--strict-mcp-config",
    "--setting-sources",
    "",
    "--no-session-persistence",
    ...(stream ? ["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"] : ["--output-format", "json"]),
    ...(schema ? ["--json-schema", JSON.stringify(schema)] : []),
  ];
}

/**
 * The system prompt, plus how to call the request's tools.
 * @param request The request.
 * @returns The text.
 */
export function systemText(request: MessagesBody): string {
  const base = typeof request.system === "string" ? request.system : (request.system ?? []).map((block) => block.text ?? "").join("\n");
  const forced = forcedTool(request);
  if (forced) {
    return `${base}\n\nGive your answer as the structured output: it is the input of the ${forced.name} tool (${forced.description ?? ""}).`.trim();
  }
  if (!request.tools?.length) {
    return base;
  }
  const list = request.tools.map((tool) => `- ${tool.name}: ${tool.description ?? ""}\n  input schema: ${JSON.stringify(tool.input_schema)}`).join("\n");
  return [
    base,
    "",
    "You can call these tools:",
    list,
    "",
    "Answer with the structured output. To use tools, list them in tool_calls (each a name and an input that matches its schema); " +
      "they run, and their results come back in the next message. You may call several at once when they don't depend on each other. " +
      "When you're done and need no more tools, leave tool_calls empty and put your answer in text. Text sent with tool calls is shown as a short progress note.",
  ].join("\n");
}

/**
 * The conversation as one prompt. A single question goes as it is; a longer conversation is written out turn by
 * turn, with each tool call and its result, for Claude to carry on. Pictures and PDFs show only as a mention here;
 * toContent sends them.
 * @param request The request.
 * @returns The prompt.
 */
export function toPrompt(request: MessagesBody): string {
  return promptParts(request)
    .map((part) => (typeof part === "string" ? part : `[${part.type === "image" ? "picture" : "document"}]`))
    .join("");
}

/**
 * The conversation as content blocks for Claude Code's streamed input: the same words as toPrompt, with each
 * picture and PDF in its place.
 * @param request The request.
 * @returns The blocks.
 */
export function toContent(request: MessagesBody): Block[] {
  const blocks: Block[] = [];
  let text = "";
  for (const part of promptParts(request)) {
    if (typeof part === "string") {
      text += part;
      continue;
    }
    if (text.trim() !== "") {
      blocks.push({ type: "text", text });
    }
    text = "";
    blocks.push({ type: part.type, source: part.source });
  }
  if (text.trim() !== "") {
    blocks.push({ type: "text", text });
  }
  return blocks;
}

/**
 * @param request The request.
 * @returns Whether any message carries a picture or a PDF.
 */
export function hasMedia(request: MessagesBody): boolean {
  return (request.messages ?? []).some((message) => typeof message.content !== "string" && message.content.some(isMedia));
}

/**
 * Finds the result in Claude Code's streamed output, one JSON object per line.
 * @param printed What it printed.
 * @returns The result line, for fromResult; everything printed when there's none, so the error says what came back.
 */
export function resultLine(printed: string): string {
  const lines = printed.split("\n").filter((line) => line.trim() !== "");
  for (let at = lines.length - 1; at >= 0; at--) {
    try {
      if ((JSON.parse(lines[at]) as { type?: unknown }).type === "result") {
        return lines[at];
      }
    } catch {
      // Not JSON; keep looking.
    }
  }
  return printed;
}

/**
 * The prompt in order: runs of words, with each picture or PDF between them.
 * @param request The request.
 * @returns The parts.
 */
function promptParts(request: MessagesBody): (string | Block)[] {
  const messages = request.messages ?? [];
  if (messages.length === 1 && messages[0].role === "user") {
    const only = messages[0].content;
    if (typeof only === "string") {
      return [only];
    }
    if (only.every((block) => block.type === "text" || isMedia(block))) {
      return joined(only.map((block) => (isMedia(block) ? block : (block.text ?? ""))), "\n\n");
    }
  }
  const names = new Map<string, string>();
  const parts: (string | Block)[] = ["<conversation>\n"];
  messages.forEach((message, index) => {
    const blocks: Block[] = typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;
    const pieces = blocks.map((block): string | Block => {
      if (block.type === "text") {
        return block.text ?? "";
      }
      if (isMedia(block)) {
        return block;
      }
      if (block.type === "tool_use") {
        names.set(String(block.id), String(block.name));
        return `<tool_call name="${block.name}">${JSON.stringify(block.input ?? {})}</tool_call>`;
      }
      if (block.type === "tool_result") {
        const name = names.get(String(block.tool_use_id)) ?? "tool";
        const content = typeof block.content === "string" ? block.content : JSON.stringify(block.content ?? "");
        return `<tool_result name="${name}">${content}</tool_result>`;
      }
      return "";
    });
    const tag = message.role === "assistant" ? "assistant" : "user";
    parts.push(`<${tag}>\n`, ...joined(pieces.filter((piece) => piece !== ""), "\n"), `\n</${tag}>`);
    if (index < messages.length - 1) {
      parts.push("\n");
    }
  });
  parts.push("\n</conversation>\n\nReply as the assistant to the last message.");
  return parts;
}

/**
 * Puts a separator between parts, like Array.join but keeping pictures as they are.
 * @param pieces The parts.
 * @param separator What goes between them.
 * @returns The parts with separators.
 */
function joined(pieces: (string | Block)[], separator: string): (string | Block)[] {
  return pieces.flatMap((piece, index) => (index === 0 ? [piece] : [separator, piece]));
}

/**
 * @param block A content block.
 * @returns Whether it's a picture or a PDF.
 */
function isMedia(block: Block): boolean {
  return block.type === "image" || block.type === "document";
}

/**
 * Turns Claude Code's JSON result into a Messages API reply.
 * @param output What Claude Code printed.
 * @param request The request, to know which tool a forced answer belongs to.
 * @param newId Makes a tool call id.
 * @returns The reply.
 */
export function fromResult(output: string, request: MessagesBody, newId: () => string): { content: Block[]; stop_reason: string } {
  let result: { is_error?: boolean; result?: unknown; structured_output?: unknown; stop_reason?: string };
  try {
    result = JSON.parse(output) as typeof result;
  } catch {
    throw new Error(`Claude Code sent back something unreadable: ${output.slice(0, 200)}`);
  }
  if (result.is_error) {
    throw new Error(`Claude said: ${String(result.result ?? "an error")}`);
  }
  const forced = forcedTool(request);
  if (forced) {
    const input = result.structured_output ?? parseJson(result.result);
    return { content: [{ type: "tool_use", id: newId(), name: forced.name, input }], stop_reason: "tool_use" };
  }
  if (request.tools?.length) {
    const answer = (result.structured_output ?? parseJson(result.result)) as { text?: unknown; tool_calls?: unknown } | null;
    const text = typeof answer?.text === "string" ? answer.text : "";
    const known = new Set(request.tools.map((tool) => tool.name));
    const calls = Array.isArray(answer?.tool_calls)
      ? (answer.tool_calls as { name?: unknown; input?: unknown }[]).filter((call) => typeof call.name === "string" && known.has(call.name))
      : [];
    const content: Block[] = [
      ...(text.trim() ? [{ type: "text", text }] : []),
      ...calls.map((call) => ({ type: "tool_use", id: newId(), name: String(call.name), input: call.input ?? {} })),
    ];
    return { content, stop_reason: calls.length > 0 ? "tool_use" : "end_turn" };
  }
  return { content: [{ type: "text", text: String(result.result ?? "") }], stop_reason: "end_turn" };
}

/**
 * @param request The request.
 * @returns The tool the request forces Claude to answer with, or null.
 */
function forcedTool(request: MessagesBody): { name: string; description?: string; input_schema: object } | null {
  if (request.tool_choice?.type !== "tool") {
    return null;
  }
  return request.tools?.find((tool) => tool.name === request.tool_choice?.name) ?? null;
}

/**
 * @param value Text that may be JSON.
 * @returns The value, or null.
 */
function parseJson(value: unknown): unknown {
  try {
    return typeof value === "string" ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

/**
 * Claude Code's environment: only what it needs to find its login, so nothing in the app's own environment
 * (an AWS or API key, a Bedrock switch) changes which account answers.
 * @param folder The login folder.
 * @returns The variables.
 */
export function childEnv(folder: string): Record<string, string> {
  const home = homedir();
  const user = process.env.USER ?? process.env.LOGNAME ?? "";
  return {
    HOME: home,
    USER: user,
    LOGNAME: user,
    TMPDIR: process.env.TMPDIR ?? tmpdir(),
    PATH: `/usr/bin:/bin:/usr/sbin:/sbin:${join(home, ".local/bin")}:/opt/homebrew/bin:/usr/local/bin`,
    CLAUDE_CONFIG_DIR: folder,
  };
}

/**
 * The real Mac: runs claude, finds it, and lists the login folders to try (the one set in the environment,
 * ~/.claude, then QbDCode's per-account folders).
 * @returns The dependencies.
 */
export function macDeps(): ClaudeCodeDeps {
  const home = homedir();
  return {
    run: runClaude,
    findBinary: () => BINARY_PLACES.map((place) => (place.startsWith("/") ? place : join(home, place))).find((path) => existsSync(path)) ?? null,
    loginFolders: () => {
      const accounts = join(home, ".qbdcode", "claude-accounts");
      const extra = existsSync(accounts) ? readdirSync(accounts).map((name) => join(accounts, name)) : [];
      return [...new Set([process.env.CLAUDE_CONFIG_DIR, join(home, ".claude"), ...extra].filter((folder): folder is string => Boolean(folder)))];
    },
  };
}

/**
 * An empty folder for Claude Code to run in, outside your home folder, so no project's instructions are picked up.
 * @returns Its path.
 */
function workFolder(): string {
  const folder = join(tmpdir(), "time-center-claude");
  mkdirSync(folder, { recursive: true });
  return folder;
}

/**
 * Runs claude with the input on stdin, in an empty folder, and returns what it prints. A run that overstays its
 * time, or is stopped, is killed.
 * @param args The program and its arguments.
 * @param input What goes in on stdin.
 * @param env The environment.
 * @param options The time limit and a stop signal.
 * @returns What it printed.
 */
const runClaude: ClaudeRun = (args, input, env, options) =>
  new Promise((resolve, reject) => {
    const [program, ...rest] = args;
    const child = spawn(program, rest, { env, cwd: workFolder(), stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => child.kill("SIGTERM"), options.timeoutMs);
    const onAbort = () => child.kill("SIGTERM");
    options.signal?.addEventListener("abort", onAbort, { once: true });
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (stderr += chunk.toString()));
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(new Error(`Couldn't start Claude Code: ${error.message}`));
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
      if (options.signal?.aborted) {
        reject(new Error("Stopped."));
        return;
      }
      if (signal) {
        reject(new Error("Claude took too long and was stopped."));
        return;
      }
      // A failed answer still prints its JSON (with is_error), which fromResult reads; only fail here without it.
      if (code !== 0 && !stdout.trim().startsWith("{")) {
        reject(new Error(`Claude Code failed: ${(stderr || stdout).trim().slice(0, 300) || `exit ${code}`}`));
        return;
      }
      resolve(stdout);
    });
    child.stdin.end(input);
  });
