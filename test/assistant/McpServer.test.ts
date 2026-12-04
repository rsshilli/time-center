import { request } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { McpServer, permissionAnswer } from "../../src/main/assistant/McpServer";

/** Sends one JSON-RPC message the way Claude Code does. */
async function rpc(config: { url: string; headers: Record<string, string> }, body: object, headers: Record<string, string> = config.headers) {
  return fetch(config.url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body) });
}

/** Sends a ping with a chosen Host header, which fetch won't let a caller set. */
function statusWithHost(config: { url: string; headers: Record<string, string> }, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const sent = request(config.url, { method: "POST", headers: { ...config.headers, Host: host } }, (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    });
    sent.on("error", reject);
    sent.end(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" }));
  });
}

describe("McpServer", () => {
  let server: McpServer;

  afterEach(() => {
    server.close();
  });

  it("should give runs that open at the same moment the real port, not port 0", async () => {
    server = new McpServer([]);
    const openings = await Promise.all([server.open({ call: vi.fn() }), server.open({ call: vi.fn() }), server.open({ call: vi.fn() })]);
    const ports = openings.map((opening) => new URL(opening.config.url).port);
    expect(new Set(ports).size).toBe(1);
    expect(Number(ports[0])).toBeGreaterThan(0);
    const pong = await (await rpc(openings[2].config, { jsonrpc: "2.0", id: 1, method: "ping" })).json();
    expect(pong.result).toEqual({});
  });

  it("should list the tools with approve, and send a call to the run whose key it carries", async () => {
    server = new McpServer([{ name: "list_todos", description: "Lists TODOs", inputSchema: { type: "object" } }]);
    const first = vi.fn(async () => ({ text: "first", isError: false }));
    const second = vi.fn(async () => ({ text: "second", isError: true }));
    const a = await server.open({ call: first });
    const b = await server.open({ call: second });

    const init = await (await rpc(a.config, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })).json();
    expect(init.result.protocolVersion).toBe("2025-06-18");
    const list = await (await rpc(a.config, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
    expect(list.result.tools.map((tool: { name: string }) => tool.name)).toEqual(["list_todos", "approve"]);

    const call = { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_todos", arguments: { x: 1 }, _meta: { "claudecode/toolUseId": "toolu_1" } } };
    expect((await (await rpc(b.config, call)).json()).result).toEqual({ content: [{ type: "text", text: "second" }], isError: true });
    expect(second).toHaveBeenCalledWith("list_todos", { x: 1 }, "toolu_1");
    expect(first).not.toHaveBeenCalled();
  });

  it("should refuse a missing or closed key, and a request for another host", async () => {
    server = new McpServer([]);
    const opening = await server.open({ call: async () => ({ text: "", isError: false }) });
    const ping = { jsonrpc: "2.0", id: 1, method: "ping" };
    expect((await rpc(opening.config, ping, {})).status).toBe(401);
    expect((await rpc(opening.config, ping, { Authorization: "Bearer 00ff" })).status).toBe(401);
    expect(await statusWithHost(opening.config, "evil.example")).toBe(403);
    expect((await rpc(opening.config, ping)).status).toBe(200);
    opening.close();
    expect((await rpc(opening.config, ping)).status).toBe(401);
  });

  it("should accept notifications and turn away server-sent events", async () => {
    server = new McpServer([]);
    const { config } = await server.open({ call: async () => ({ text: "", isError: false }) });
    expect((await rpc(config, { jsonrpc: "2.0", method: "notifications/initialized" })).status).toBe(202);
    expect((await fetch(config.url, { headers: config.headers })).status).toBe(405);
  });
});

describe("permissionAnswer", () => {
  it("should pass the input back when allowed and give the reason when denied", () => {
    expect(JSON.parse(permissionAnswer(true, { command: "ls" }))).toEqual({ behavior: "allow", updatedInput: { command: "ls" } });
    expect(JSON.parse(permissionAnswer(false, {}, "Ryan said no."))).toEqual({ behavior: "deny", message: "Ryan said no." });
  });
});
