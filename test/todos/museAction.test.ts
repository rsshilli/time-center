import { describe, expect, it, vi } from "vitest";
import { MAX_MUSE_CHARS, MUSE_URL, PERSONAL_BROWSER, museAction, museText } from "../../src/main/todos/museAction";
import type { Todo } from "../../src/shared/ipc";

/** A TODO with only the fields the action reads filled in. */
const todo = (fields: Partial<Todo> = {}): Todo => ({ id: 42, markdown: "Book the **dentist**", source: null, ...fields }) as Todo;

describe("museAction", () => {
  it("should copy the message and open Muse in the personal browser", async () => {
    const copy = vi.fn();
    const run = vi.fn(async () => "");
    const action = museAction({ callTranscript: () => null, run, copy });

    await expect(action.run(todo())).resolves.toEqual({ action: "muse", label: "Copied for Muse", url: null });
    expect(copy).toHaveBeenCalledWith("Help me get this done. It's a TODO from my list:\n\nBook the **dentist**");
    expect(run).toHaveBeenCalledWith("/usr/bin/open", ["-a", PERSONAL_BROWSER, MUSE_URL], {});
  });

  it("should fail when the browser can't be opened, after copying", async () => {
    const copy = vi.fn();
    const action = museAction({ callTranscript: () => null, run: () => Promise.reject(new Error("no app")), copy });
    await expect(action.run(todo())).rejects.toThrow("no app");
    expect(copy).toHaveBeenCalled();
  });
});

describe("museText", () => {
  it("should cut a long item to what a chat box takes", () => {
    expect(museText(todo({ markdown: "x".repeat(MAX_MUSE_CHARS * 2) }), { callTranscript: () => null })).toHaveLength(MAX_MUSE_CHARS);
  });
});
