import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { canAlwaysAllow, describePermission, looksOnly, permissionNeed, readOnlyCommand, stepLabel, toolTitle } from "../../src/main/assistant/agentPolicy";

const workspaceDir = mkdtempSync(join(tmpdir(), "rb-policy-workspace-"));
const context = { workspaceDir, scheduled: false, allowedInChat: new Set<string>() };

describe("permissionNeed", () => {
  it("should allow looking and writing in RyanBot's own folder, and ask about anything else", () => {
    expect(permissionNeed("mcp__claude_ai_Gmail__search_threads", {}, context)).toEqual({ kind: "allow" });
    expect(permissionNeed("Write", { file_path: join(workspaceDir, "memory", "2026-12-03.md") }, context)).toEqual({ kind: "allow" });
    expect(permissionNeed("Write", { file_path: join(homedir(), "Desktop", "x.txt") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Bash", { command: "rm -rf ~/Downloads/x" }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("mcp__claude_ai_Gmail__send_message", {}, context)).toEqual({ kind: "ask" });
  });

  it("should not count a path that climbs out of RyanBot's folder, or the folder itself, as inside it", () => {
    expect(permissionNeed("Edit", { file_path: join(workspaceDir, "..", ".zshrc") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Write", { file_path: `${workspaceDir}-evil/x.md` }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Write", { file_path: "memory/x.md" }, context)).toEqual({ kind: "ask" });
  });

  it("should refuse changes in a scheduled run, with a reason, and allow what you allowed in this chat", () => {
    const denied = permissionNeed("Bash", { command: "touch x" }, { ...context, scheduled: true });
    expect(denied.kind).toBe("deny");
    const gmail = "mcp__claude_ai_Gmail__send_message";
    expect(permissionNeed(gmail, {}, { ...context, allowedInChat: new Set([gmail]) })).toEqual({ kind: "allow" });
    expect(permissionNeed(gmail, {}, { ...context, scheduled: true, allowedInChat: new Set([gmail]) }).kind).toBe("deny");
  });

  it("should never let an always-allow cover commands, file writes or browser clicks", () => {
    const allowedInChat = new Set(["Bash", "Write", "mcp__playwright__browser_click"]);
    expect(permissionNeed("Bash", { command: "rm -rf ~" }, { ...context, allowedInChat })).toEqual({ kind: "ask" });
    expect(permissionNeed("Write", { file_path: join(homedir(), ".zshrc") }, { ...context, allowedInChat })).toEqual({ kind: "ask" });
    expect(permissionNeed("mcp__playwright__browser_click", {}, { ...context, allowedInChat })).toEqual({ kind: "ask" });
  });

  it("should not let a scheduled run set up or cancel scheduled tasks", () => {
    expect(permissionNeed("mcp__timecenter__schedule_task", {}, { ...context, scheduled: true }).kind).toBe("deny");
    expect(permissionNeed("mcp__timecenter__cancel_task", {}, { ...context, scheduled: true }).kind).toBe("deny");
    expect(permissionNeed("mcp__timecenter__schedule_task", {}, context)).toEqual({ kind: "allow" });
    expect(permissionNeed("mcp__timecenter__list_todos", {}, { ...context, scheduled: true })).toEqual({ kind: "allow" });
  });

  it("should ask before writing hidden files, non-notes, SOUL.md or AGENTS.md in RyanBot's folder", () => {
    expect(permissionNeed("Write", { file_path: join(workspaceDir, ".git", "config") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Write", { file_path: join(workspaceDir, "run.sh") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Edit", { file_path: join(workspaceDir, "SOUL.md") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Edit", { file_path: join(workspaceDir, "AGENTS.md") }, context)).toEqual({ kind: "ask" });
    expect(permissionNeed("Edit", { file_path: join(workspaceDir, "MEMORY.md") }, context)).toEqual({ kind: "allow" });
  });
});

describe("canAlwaysAllow", () => {
  it("should offer always-allow only for connector tools", () => {
    expect(canAlwaysAllow("mcp__claude_ai_Gmail__send_message")).toBe(true);
    expect(canAlwaysAllow("Bash")).toBe(false);
    expect(canAlwaysAllow("Write")).toBe(false);
    expect(canAlwaysAllow("mcp__playwright__browser_click")).toBe(false);
    expect(canAlwaysAllow("mcp__timecenter__schedule_task")).toBe(false);
  });
});

describe("permissionNeed with links", () => {
  it("should ask when a link inside RyanBot's folder points a note somewhere else", () => {
    const dir = mkdtempSync(join(tmpdir(), "rb-policy-"));
    const outside = mkdtempSync(join(tmpdir(), "rb-outside-"));
    try {
      symlinkSync(outside, join(dir, "memory"));
      const linked = { ...context, workspaceDir: dir };
      expect(permissionNeed("Write", { file_path: join(dir, "memory", "x.md") }, linked)).toEqual({ kind: "ask" });
      expect(permissionNeed("Write", { file_path: join(dir, "notes.md") }, linked)).toEqual({ kind: "allow" });
    } finally {
      rmSync(dir, { recursive: true, force: true });
      rmSync(outside, { recursive: true, force: true });
    }
  });
});

describe("looksOnly", () => {
  it("should treat get/list/search connector tools, browsing and fetch as reads, and clicks and sends as changes", () => {
    expect(looksOnly("mcp__claude_ai_Atlassian_MCP__getJiraIssue", {})).toBe(true);
    expect(looksOnly("mcp__claude_ai_Atlassian_MCP__executeRead", {})).toBe(true);
    expect(looksOnly("mcp__claude_ai_Atlassian_MCP__executeWrite", {})).toBe(false);
    expect(looksOnly("mcp__claude_ai_Google_Calendar__create_event", {})).toBe(false);
    expect(looksOnly("mcp__playwright__browser_snapshot", {})).toBe(true);
    expect(looksOnly("mcp__playwright__browser_click", {})).toBe(false);
    expect(looksOnly("mcp__playwright__browser_tabs", { action: "close" })).toBe(false);
    expect(looksOnly("mcp__fetch__fetch", {})).toBe(true);
    expect(looksOnly("mcp__timecenter__add_todo", {})).toBe(true);
    expect(looksOnly("Read", { file_path: join(homedir(), "Documents", "notes.txt") })).toBe(true);
    expect(looksOnly("WebFetch", { url: "https://example.com" })).toBe(true);
  });

  it("should need a whole word for a read verb, and not count suggest as one", () => {
    expect(looksOnly("mcp__x__getaway_send", {})).toBe(false);
    expect(looksOnly("mcp__x__listen_and_post", {})).toBe(false);
    expect(looksOnly("mcp__claude_ai_Google_Calendar__suggest_time", {})).toBe(false);
    expect(looksOnly("mcp__claude_ai_Gmail__search_threads", {})).toBe(true);
  });

  it("should ask before reading a secret, or searching file contents across the whole home folder", () => {
    for (const path of [".ssh/id_rsa", ".aws/credentials", "projects/x/.env", "projects/x/.env.local", "Library/Keychains/login.keychain-db", ".claude.json"]) {
      expect(looksOnly("Read", { file_path: join(homedir(), path) }), path).toBe(false);
    }
    expect(looksOnly("Glob", { pattern: "**/*", path: join(homedir(), ".aws") })).toBe(false);
    expect(looksOnly("Grep", { pattern: "AKIA", path: homedir() })).toBe(false);
    expect(looksOnly("Grep", { pattern: "AKIA", path: "/" })).toBe(false);
    expect(looksOnly("Grep", { pattern: "toolbox", path: join(homedir(), "Library", "Logs") })).toBe(true);
  });
});

describe("readOnlyCommand", () => {
  it("should allow pipelines of read commands", () => {
    expect(readOnlyCommand("ls -la ~/Applications | grep -i toolbox")).toBe(true);
    expect(readOnlyCommand("mdfind -name Toolbox && defaults read com.jetbrains.toolbox")).toBe(true);
    expect(readOnlyCommand("find ~/Library -name '*.plist' -maxdepth 2")).toBe(true);
    expect(readOnlyCommand('grep -i "jetbrains toolbox" ~/Library/Logs/x.log')).toBe(true);
  });

  it("should ask about the reviewers' bypasses: quoted flags, shell expansion, git hooks, brew and secrets", () => {
    for (const command of [
      "find . '-exec' rm {} +",
      'find . "-delete"',
      "sort '-o' ~/.zshrc names.txt",
      "sort -uo ~/.zshrc names.txt",
      "sort --compress-program=sh x",
      "sort --out=/tmp/x names.txt",
      "rg '--pre=sh' x",
      "file -bC x",
      "ls *(e:'rm x':)",
      "cat =(rm x)",
      'echo "${(e)x}"',
      "echo $HOME",
      "ls {a,b}",
      "ls a\\ b",
      "ls ; rm x",
      "ls || rm x",
      "ls |& rm x",
      "=rm x",
      "git status",
      "git log --oneline -5",
      "brew info x",
      "cat ~/.ssh/id_rsa",
      "cat ~/.s'sh'/id_rsa",
      "head ~/.aws/credentials",
      "grep -r AKIA ~",
      "grep -ri AKIA /Users",
      "rg AKIA ~",
      "ls ~/\"Library/Application Support/Google/Chrome\"",
    ]) {
      expect(readOnlyCommand(command), command).toBe(false);
    }
  });

  it("should ask about anything that writes, deletes, runs a command inside, or runs in the background", () => {
    for (const command of [
      "rm -rf /Applications/JetBrains\\ Toolbox.app",
      "echo hi > ~/.zshrc",
      "ls $(rm -rf ~)",
      "ls `rm x`",
      "find . -name x -delete",
      "find . -exec rm {} \\;",
      "defaults write com.apple.dock autohide -bool true",
      "brew uninstall jetbrains-toolbox",
      "git branch new-branch",
      "git diff --output=/tmp/x",
      "sort -o ~/.zshrc names.txt",
      "rg --pre ./evil pattern",
      "sleep 100 & ls",
      "ls\nrm x",
      "osascript -e 'tell app \"Finder\" to delete'",
      "",
    ]) {
      expect(readOnlyCommand(command), command).toBe(false);
    }
  });
});

describe("describePermission", () => {
  it("should show the command with its reason, and a file's path with its contents", () => {
    expect(describePermission("Bash", { command: "brew uninstall x", description: "Remove x" })).toEqual({ title: "Run a command: Remove x", text: "brew uninstall x" });
    expect(describePermission("Write", { file_path: join(homedir(), "a.txt"), content: "hello" })).toEqual({ title: "Write ~/a.txt", text: "hello" });
    expect(describePermission("Edit", { file_path: "/tmp/a", old_string: "a", new_string: "b" }).text).toBe("- a\n+ b");
    expect(describePermission("mcp__claude_ai_Gmail__send_message", { to: "x" }).title).toBe("Use Gmail: send message");
  });
});

describe("stepLabel", () => {
  it("should say what a tool did and how it ended, and skip housekeeping", () => {
    expect(stepLabel("WebSearch", { query: "uninstall toolbox" }, "done")).toBe("Searched the web for uninstall toolbox");
    expect(stepLabel("Bash", { command: "ls" }, "denied")).toBe("Ran ls (not allowed)");
    expect(stepLabel("Read", { file_path: join(homedir(), "x") }, "failed")).toBe("Read ~/x (failed)");
    expect(stepLabel("ToolSearch", {}, "done")).toBeNull();
    expect(stepLabel("mcp__timecenter__list_todos", {}, "done")).toBeNull();
  });
});

describe("toolTitle", () => {
  it("should name connector and browser tools in plain words", () => {
    expect(toolTitle("mcp__claude_ai_Google_Calendar__list_events")).toBe("Google Calendar: list events");
    expect(toolTitle("mcp__claude_ai_Atlassian_MCP__getJiraIssue")).toBe("Atlassian MCP: get jira issue");
    expect(toolTitle("mcp__playwright__browser_navigate")).toBe("Browser: navigate");
  });
});
