import { randomBytes, timingSafeEqual } from "node:crypto";
import { type IncomingMessage, type Server, type ServerResponse, createServer } from "node:http";
import type { AddressInfo } from "node:net";

/** The MCP server's name, which Claude Code puts before each tool: mcp__timecenter__list_todos. */
export const SERVER_NAME = "timecenter";

/** The tool Claude Code asks before anything that needs permission. */
export const APPROVE_TOOL = "approve";

/** The largest request read, in bytes. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** A tool as MCP lists it. */
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** What one Claude Code run's tool calls go to. */
export interface McpHandler {
  /**
   * Runs a tool.
   * @param name The tool, without the mcp__timecenter__ part.
   * @param args Its input.
   * @param toolUseId The tool_use block that called it, when Claude Code says.
   * @returns The text Claude reads, and whether it's an error.
   */
  call(name: string, args: Record<string, unknown>, toolUseId: string | null): Promise<{ text: string; isError: boolean }>;
}

/** A run's place on the server: the MCP config to give Claude Code, and how to take it off. */
export interface McpOpening {
  /** The --mcp-config value naming this server, with the run's own key. */
  config: { type: "http"; url: string; headers: Record<string, string> };
  close(): void;
}

/**
 * A small MCP server over HTTP on 127.0.0.1, inside Time Center, that gives RyanBot's Claude Code runs Time Center's
 * own tools and the permission check (approve). Each run gets its own random key, which picks the handler its
 * calls go to; a request without a known key, or with a Host other than this address, is refused.
 */
export class McpServer {
  private server: Server | null = null;
  private port = 0;
  private ready: Promise<void> | null = null;
  private readonly handlers = new Map<string, McpHandler>();

  /** @param tools The tools listed, besides approve. */
  constructor(private readonly tools: readonly McpTool[]) {}

  /**
   * Gives a run its key and starts the server the first time.
   * @param handler Where the run's calls go.
   * @returns Its config, and how to remove it.
   */
  async open(handler: McpHandler): Promise<McpOpening> {
    await this.listen();
    const key = randomBytes(24).toString("hex");
    this.handlers.set(key, handler);
    return {
      config: { type: "http", url: `http://127.0.0.1:${this.port}/mcp`, headers: { Authorization: `Bearer ${key}` } },
      close: () => {
        this.handlers.delete(key);
      },
    };
  }

  /** Stops the server. */
  close(): void {
    this.server?.close();
    this.server = null;
    this.ready = null;
  }

  /**
   * Starts listening on a free port, once. Runs that open at the same moment wait for the same start, so none gets
   * port 0; a start that fails is forgotten, so the next run tries again.
   */
  private listen(): Promise<void> {
    this.ready ??= this.start().catch((error: unknown) => {
      this.server?.close();
      this.server = null;
      this.ready = null;
      throw error;
    });
    return this.ready;
  }

  /**
   * Creates the server and waits until it's listening.
   */
  private async start(): Promise<void> {
    const server = createServer((request, response) => {
      this.handle(request, response).catch(() => {
        if (!response.headersSent) {
          response.writeHead(500).end();
        }
      });
    });
    this.server = server;
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    this.port = (server.address() as AddressInfo).port;
  }

  /**
   * Answers one request: checks the key and address, then the JSON-RPC message.
   * @param request The request.
   * @param response The response.
   */
  private async handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    if (request.headers.host !== `127.0.0.1:${this.port}`) {
      response.writeHead(403).end();
      return;
    }
    const handler = this.handlerFor(request.headers.authorization);
    if (!handler) {
      response.writeHead(401).end();
      return;
    }
    if (request.method !== "POST") {
      // No server-sent events: Claude Code carries on without them.
      response.writeHead(405).end();
      return;
    }
    const body = await readBody(request);
    let message: { id?: unknown; method?: unknown; params?: Record<string, unknown> };
    try {
      message = JSON.parse(body) as typeof message;
    } catch {
      response.writeHead(400).end();
      return;
    }
    if (message.id === undefined || message.id === null) {
      response.writeHead(202).end();
      return;
    }
    const result = await this.answer(String(message.method), message.params ?? {}, handler);
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ jsonrpc: "2.0", id: message.id, ...result }));
  }

  /**
   * The handler a request's key belongs to.
   * @param authorization The Authorization header.
   * @returns The handler, or null.
   */
  private handlerFor(authorization: string | undefined): McpHandler | null {
    const key = /^Bearer ([0-9a-f]+)$/.exec(authorization ?? "")?.[1];
    if (!key) {
      return null;
    }
    for (const [known, handler] of this.handlers) {
      if (known.length === key.length && timingSafeEqual(Buffer.from(known), Buffer.from(key))) {
        return handler;
      }
    }
    return null;
  }

  /**
   * Answers a JSON-RPC method.
   * @param method The method.
   * @param params Its parameters.
   * @param handler The run's handler.
   * @returns The result or error part of the reply.
   */
  private async answer(method: string, params: Record<string, unknown>, handler: McpHandler): Promise<{ result: unknown } | { error: unknown }> {
    if (method === "initialize") {
      return {
        result: { protocolVersion: String(params.protocolVersion ?? "2025-06-18"), capabilities: { tools: {} }, serverInfo: { name: SERVER_NAME, version: "1" } },
      };
    }
    if (method === "tools/list") {
      return { result: { tools: [...this.tools, APPROVE_DEFINITION] } };
    }
    if (method === "tools/call") {
      const name = String(params.name ?? "");
      const args = typeof params.arguments === "object" && params.arguments !== null ? (params.arguments as Record<string, unknown>) : {};
      const meta = typeof params._meta === "object" && params._meta !== null ? (params._meta as Record<string, unknown>) : {};
      const toolUseId = typeof meta["claudecode/toolUseId"] === "string" ? meta["claudecode/toolUseId"] : null;
      const { text, isError } = await handler.call(name, args, toolUseId);
      return { result: { content: [{ type: "text", text }], ...(isError ? { isError: true } : {}) } };
    }
    if (method === "ping" || method === "server/discover") {
      return { result: {} };
    }
    return { error: { code: -32601, message: `Unknown method ${method}` } };
  }
}

/** The permission check Claude Code calls before a tool that needs Ryan's OK. */
const APPROVE_DEFINITION: McpTool = {
  name: APPROVE_TOOL,
  description: "Time Center's permission check. Claude Code calls this itself; never call it.",
  inputSchema: {
    type: "object",
    properties: { tool_name: { type: "string" }, input: { type: "object" }, tool_use_id: { type: "string" } },
    required: ["tool_name", "input"],
  },
};

/**
 * Reads a request's body, refusing one too large.
 * @param request The request.
 * @returns The body.
 */
async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) {
      throw new Error("Request too large.");
    }
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * The approve tool's answer, as Claude Code reads it.
 * @param allow Whether Ryan allowed it.
 * @param input The tool's input, passed back unchanged when allowed.
 * @param message Why not, when denied.
 * @returns The text.
 */
export function permissionAnswer(allow: boolean, input: unknown, message = ""): string {
  return JSON.stringify(allow ? { behavior: "allow", updatedInput: input } : { behavior: "deny", message });
}
