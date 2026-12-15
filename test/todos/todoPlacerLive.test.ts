import { describe, expect, it } from "vitest";
import { ClaudeCode } from "../../src/main/calendar/ClaudeCode";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";
import { placeTodo } from "../../src/main/todos/todoPlacer";
import type { NewTodo, TodoSection } from "../../src/shared/ipc";

/**
 * Places call items with the real Sonnet against a made-up list shaped like Ryan's: a deck he's getting feedback
 * on, a code review, personal errands. It costs real calls, so it runs only with RYANBOT_LIVE=1.
 */
describe.skipIf(process.env.RYANBOT_LIVE !== "1")("placeTodo with the real Sonnet", () => {
  it("should put feedback on the deck under the deck, and an unrelated item at the top", async () => {
    const store = new Store(":memory:");
    const todos = new TodoStore(store.db);
    const now = Date.now();
    const add = (markdown: string, section: TodoSection = "work", parentId: number | null = null) =>
      todos.addTodo({ markdown, section, source: null, parentId }, now);
    const deck = add('"The AI Hierarchy of Needs" deck');
    add("Add speaker notes to the intro slides", "work", deck);
    add("Review Truman's PR 6500 (sync in CI)");
    add("Q1 hiring plan for the platform team");
    add("Buy dog food", "personal");
    add("Plan Christmas dinner", "personal");
    const source = { recordingId: 220, title: "Ryan / Nate: AI knowledge docs jam", saidAt: now };
    const deps = { model: new ClaudeCode("sonnet"), todos: () => todos.listTodos(), now: () => now, log: (message: string) => console.log(message) };
    const item = (markdown: string): NewTodo => ({ markdown, section: "work", source });

    const examples = await placeTodo(deps, item("You: add non-technical examples to the slides"));
    const levels = await placeTodo(deps, item("You: add a slide about not skipping levels"));
    const unrelated = await placeTodo(deps, item("You: renew the AWS reserved instances before Friday"));
    console.log("PLACED:", { examples, levels, unrelated, deck });

    expect(examples).toBe(deck);
    expect(levels).toBe(deck);
    expect(unrelated).toBeNull();
    store.close();
  }, 180_000);
});
