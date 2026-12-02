import { describe, expect, it, vi } from "vitest";
import { buildArgs, ClaudeCode, type ClaudeCodeDeps, childEnv, fromResult, hasMedia, resultLine, systemText, toContent, toPrompt } from "../../src/main/calendar/ClaudeCode";

/** A JSON result as Claude Code prints it. */
const result = (fields: object) => JSON.stringify({ type: "result", is_error: false, ...fields });

/** A fake Mac: claude installed, two login folders, the second signed in. */
function fakeMac(answer: string): ClaudeCodeDeps & { run: ReturnType<typeof vi.fn> } {
  const run = vi.fn(async (args: string[], _input: string, env: Record<string, string>) => {
    if (args[1] === "auth") {
      return JSON.stringify({ loggedIn: env.CLAUDE_CONFIG_DIR === "/signed-in", authMethod: "claude.ai", subscriptionType: "team" });
    }
    return answer;
  });
  return { run, findBinary: () => "/bin/claude", loginFolders: () => ["/signed-out", "/signed-in"] };
}

const TOOL = { name: "add_todo", description: "Adds a TODO.", input_schema: { type: "object", properties: { text: { type: "string" } } } };

describe("ClaudeCode", () => {
  it("should run on the signed-in login, with the request's system prompt and model, and nothing else switched on", async () => {
    const mac = fakeMac(result({ result: "Hello" }));
    const client = new ClaudeCode("sonnet", mac);

    const reply = await client.invoke({ system: "Be brief.", messages: [{ role: "user", content: "Hi" }] });

    expect(reply).toEqual({ content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn" });
    const [args, input, env] = mac.run.mock.calls.at(-1)!;
    expect(args).toEqual(["/bin/claude", ...buildArgs("sonnet", "Be brief.", null)]);
    expect(input).toBe("Hi");
    expect(env.CLAUDE_CONFIG_DIR).toBe("/signed-in");
    expect(client.describe()).toBe("your Claude team subscription, through Claude Code");
  });

  it("should look for the login once, not on every answer", async () => {
    const mac = fakeMac(result({ result: "ok" }));
    const client = new ClaudeCode("haiku", mac);
    await client.invoke({ messages: [{ role: "user", content: "a" }] });
    await client.invoke({ messages: [{ role: "user", content: "b" }] });
    expect(mac.run.mock.calls.filter(([args]) => args[1] === "auth")).toHaveLength(2);
  });

  it("should say plainly when Claude Code isn't installed or isn't signed in", async () => {
    await expect(new ClaudeCode("haiku", { ...fakeMac(""), findBinary: () => null }).invoke({})).rejects.toThrow(/isn't installed/);
    await expect(new ClaudeCode("haiku", { ...fakeMac(""), loginFolders: () => ["/signed-out"] }).invoke({})).rejects.toThrow(/isn't signed in/);
  });

  it("should pass on Claude's own error, such as a usage limit", async () => {
    const mac = fakeMac(JSON.stringify({ is_error: true, result: "Claude usage limit reached" }));
    await expect(new ClaudeCode("opus", mac).invoke({ messages: [{ role: "user", content: "x" }] })).rejects.toThrow("Claude said: Claude usage limit reached");
  });
});

describe("ClaudeCode with pictures", () => {
  it("should stream a request with a picture in as JSON and read the result line from the streamed output", async () => {
    const printed = [JSON.stringify({ type: "system", subtype: "init" }), result({ result: "A login page." }), ""].join("\n");
    const mac = fakeMac(printed);
    const picture = { type: "image", source: { type: "base64", media_type: "image/png", data: "AQID" } };
    const reply = await new ClaudeCode("opus", mac).invoke({ messages: [{ role: "user", content: [{ type: "text", text: "What's this?" }, picture] }] });

    expect(reply).toEqual({ content: [{ type: "text", text: "A login page." }], stop_reason: "end_turn" });
    const [args, input] = mac.run.mock.calls.at(-1) as [string[], string];
    expect(args).toEqual(expect.arrayContaining(["--input-format", "stream-json", "--output-format", "stream-json", "--verbose"]));
    expect(args).not.toContain("json");
    expect(JSON.parse(input)).toEqual({ type: "user", message: { role: "user", content: [{ type: "text", text: "What's this?\n\n" }, picture] } });
  });
});

describe("toContent", () => {
  it("should keep pictures and PDFs in their place within a written-out conversation", () => {
    const pdf = { type: "document", source: { type: "base64", media_type: "application/pdf", data: "cGRm" } };
    const request = {
      messages: [
        { role: "user", content: [{ type: "text", text: "Read this" }, pdf] },
        { role: "assistant", content: [{ type: "text", text: "Done." }] },
        { role: "user", content: "Summarise it" },
      ],
    };
    expect(toContent(request)).toEqual([
      { type: "text", text: "<conversation>\n<user>\nRead this\n" },
      pdf,
      { type: "text", text: "\n</user>\n<assistant>\nDone.\n</assistant>\n<user>\nSummarise it\n</user>\n</conversation>\n\nReply as the assistant to the last message." },
    ]);
    expect(toPrompt(request)).toContain("Read this\n[document]\n</user>");
    expect(hasMedia(request)).toBe(true);
    expect(hasMedia({ messages: [{ role: "user", content: "hi" }] })).toBe(false);
  });
});

describe("resultLine", () => {
  it("should find the result among the streamed lines, or give back everything when there's none", () => {
    expect(resultLine(`{"type":"assistant"}\n${result({ result: "ok" })}\n`)).toBe(result({ result: "ok" }));
    expect(resultLine("Error: not logged in")).toBe("Error: not logged in");
  });
});

describe("fromResult", () => {
  const ids = () => {
    let n = 0;
    return () => `id${++n}`;
  };

  it("should turn a forced tool's structured answer into that tool's call", () => {
    const request = { tools: [TOOL], tool_choice: { type: "tool", name: "add_todo" } };
    expect(fromResult(result({ structured_output: { text: "Call Jane" } }), request, ids())).toEqual({
      content: [{ type: "tool_use", id: "id1", name: "add_todo", input: { text: "Call Jane" } }],
      stop_reason: "tool_use",
    });
  });

  it("should turn text plus tool calls into blocks, and drop calls to tools that weren't offered", () => {
    const request = { tools: [TOOL] };
    const answer = { text: "On it.", tool_calls: [{ name: "add_todo", input: { text: "A" } }, { name: "rm_rf", input: {} }] };
    expect(fromResult(result({ structured_output: answer }), request, ids())).toEqual({
      content: [
        { type: "text", text: "On it." },
        { type: "tool_use", id: "id1", name: "add_todo", input: { text: "A" } },
      ],
      stop_reason: "tool_use",
    });
  });

  it("should end the turn when tools were offered but none was called, leaving out blank text", () => {
    const answered = fromResult(result({ structured_output: { text: "Done.", tool_calls: [] } }), { tools: [TOOL] }, ids());
    expect(answered).toEqual({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn" });
    expect(fromResult(result({ structured_output: { text: "  \n", tool_calls: [{ name: "add_todo", input: {} }] } }), { tools: [TOOL] }, ids()).content).toHaveLength(1);
  });

  it("should refuse output that isn't Claude Code's JSON", () => {
    expect(() => fromResult("Segmentation fault", {}, ids())).toThrow(/unreadable/);
  });
});

describe("toPrompt", () => {
  it("should send a single question as it is", () => {
    expect(toPrompt({ messages: [{ role: "user", content: "What's new?" }] })).toBe("What's new?");
    expect(toPrompt({ messages: [{ role: "user", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }] }] })).toBe("a\n\nb");
  });

  it("should write a conversation out with each tool call and its named result", () => {
    const prompt = toPrompt({
      messages: [
        { role: "user", content: [{ type: "text", text: "Add it" }] },
        { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "add_todo", input: { text: "A" } }] },
        { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: "Added TODO #4." }] },
      ],
    });
    expect(prompt).toContain('<assistant>\n<tool_call name="add_todo">{"text":"A"}</tool_call>\n</assistant>');
    expect(prompt).toContain('<tool_result name="add_todo">Added TODO #4.</tool_result>');
    expect(prompt.endsWith("Reply as the assistant to the last message.")).toBe(true);
  });
});

describe("systemText", () => {
  it("should list the tools and how to call them, or name the forced tool", () => {
    expect(systemText({ system: "You are RyanBot.", tools: [TOOL] })).toMatch(/You are RyanBot\.[\s\S]*- add_todo: Adds a TODO\.[\s\S]*tool_calls/);
    expect(systemText({ system: [{ type: "text", text: "Sort it." }], tools: [TOOL], tool_choice: { type: "tool", name: "add_todo" } })).toMatch(
      /^Sort it\.\n\nGive your answer as the structured output: it is the input of the add_todo tool/,
    );
    expect(systemText({ system: "Plain." })).toBe("Plain.");
  });
});

describe("childEnv", () => {
  it("should hand Claude Code only its login folder and the basics, never an API key or a Bedrock switch", () => {
    process.env.ANTHROPIC_API_KEY = "should-not-pass";
    process.env.CLAUDE_CODE_USE_BEDROCK = "1";
    const env = childEnv("/login");
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.CLAUDE_CODE_USE_BEDROCK;
    expect(Object.keys(env).sort()).toEqual(["CLAUDE_CONFIG_DIR", "HOME", "LOGNAME", "PATH", "TMPDIR", "USER"]);
    expect(env.CLAUDE_CONFIG_DIR).toBe("/login");
  });
});

describe("buildArgs", () => {
  it("should switch off Claude Code's tools, MCP servers, settings and saved sessions, and add the schema when given", () => {
    const args = buildArgs("opus", "S", { type: "object" });
    expect(args.slice(0, 5)).toEqual(["-p", "--model", "opus", "--system-prompt", "S"]);
    expect(args).toEqual(expect.arrayContaining(["--tools", "", "--strict-mcp-config", "--setting-sources", "--no-session-persistence"]));
    expect(args.slice(-2)).toEqual(["--json-schema", '{"type":"object"}']);
  });
});
