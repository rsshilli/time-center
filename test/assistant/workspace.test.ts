import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MAX_FILE_CHARS, WORKSPACE_FILES, Workspace, localDay } from "../../src/main/assistant/workspace";

describe("Workspace", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "ryanbot-ws-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("should write every starting file with the bot's name, and a daily notes folder", () => {
    new Workspace(dir).ensure("Jeeves");
    for (const file of WORKSPACE_FILES) {
      expect(readFileSync(join(dir, file), "utf8").length).toBeGreaterThan(0);
    }
    expect(readFileSync(join(dir, "IDENTITY.md"), "utf8")).toContain("**Name:** Jeeves");
    expect(readFileSync(join(dir, "SOUL.md"), "utf8")).toContain("who Jeeves is");
    writeFileSync(join(dir, "memory", "x.md"), "ok");
  });

  it("should never overwrite a file that's already there", () => {
    writeFileSync(join(dir, "SOUL.md"), "My own soul");
    new Workspace(dir).ensure("RyanBot");
    expect(readFileSync(join(dir, "SOUL.md"), "utf8")).toBe("My own soul");
  });

  it("should put the files in the prompt in order, with today's and yesterday's notes", () => {
    const workspace = new Workspace(dir);
    workspace.ensure("RyanBot");
    const now = new Date(2026, 11, 3, 10).getTime();
    writeFileSync(join(dir, "memory", "2026-12-03.md"), "Today: fixed the build");
    writeFileSync(join(dir, "memory", "2026-12-02.md"), "Yesterday: planned it");
    writeFileSync(join(dir, "memory", "2026-11-01.md"), "Long ago");
    const text = workspace.context(now);
    expect(text.indexOf('name="SOUL.md"')).toBeLessThan(text.indexOf('name="MEMORY.md"'));
    expect(text).toContain("Today: fixed the build");
    expect(text).toContain("Yesterday: planned it");
    expect(text).not.toContain("Long ago");
  });

  it("should cut a long file and skip missing ones", () => {
    writeFileSync(join(dir, "MEMORY.md"), "m".repeat(MAX_FILE_CHARS + 500));
    const text = new Workspace(dir).context(Date.now());
    expect(text).not.toContain('name="SOUL.md"');
    expect(text).toContain("cut here");
    expect(text.length).toBeLessThan(MAX_FILE_CHARS + 300);
  });

  it("should name today's notes file by the local day", () => {
    expect(new Workspace(dir).todayNotes(new Date(2026, 0, 5, 23, 30).getTime())).toBe(join("memory", "2026-01-05.md"));
    expect(localDay(new Date(2026, 11, 31, 0, 1).getTime())).toBe("2026-12-31");
  });
});
