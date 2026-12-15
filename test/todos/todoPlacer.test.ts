import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";
import { buildPlaceRequest, describePlaces, firstLine, placeTodo, readPlace } from "../../src/main/todos/todoPlacer";
import type { NewTodo, TodoSection } from "../../src/shared/ipc";

const NOW = new Date(2026, 11, 14, 9).getTime();

/** A Messages API reply that answers through the placing tool. */
const answer = (parent: unknown, name = "place_todo") => ({ content: [{ type: "tool_use", name, input: { parent } }] });

describe("todoPlacer", () => {
  let store: Store;
  let todos: TodoStore;

  beforeEach(() => {
    store = new Store(":memory:");
    todos = new TodoStore(store.db);
  });

  afterEach(() => {
    store.close();
  });

  /** Adds an item, under another if given. */
  const add = (markdown: string, parentId: number | null = null, section: TodoSection = "work") =>
    todos.addTodo({ markdown, section, source: null, parentId }, NOW);

  const fromCall: NewTodo = {
    markdown: "You: add a slide on not skipping levels",
    section: "work",
    source: { recordingId: 220, title: "Ryan / Nate: AI knowledge docs jam", saidAt: NOW },
  };

  describe("placeTodo", () => {
    it("should place an item under the open TODO Claude picks", async () => {
      const deck = add("AI Hierarchy of Needs deck");
      add("Buy dog food", null, "personal");
      const model = { invoke: vi.fn(async () => answer(deck)) };

      const parent = await placeTodo({ model, todos: () => todos.listTodos(), now: () => NOW, log: vi.fn() }, fromCall);

      expect(parent).toBe(deck);
      const sent = JSON.stringify(model.invoke.mock.calls[0]);
      expect(sent).toContain(`${deck}. [Work] AI Hierarchy of Needs deck`);
      expect(sent).toContain("Ryan / Nate: AI knowledge docs jam");
    });

    it("should place an item at the top when Claude answers 0, a done item, or an id that isn't on the list", async () => {
      const deck = add("Deck");
      const done = add("Old project");
      todos.setDone(done, true, NOW);
      const deps = (reply: unknown) => ({ model: { invoke: async () => reply }, todos: () => todos.listTodos(), now: () => NOW, log: vi.fn() });

      expect(await placeTodo(deps(answer(0)), fromCall)).toBeNull();
      expect(await placeTodo(deps(answer(done)), fromCall)).toBeNull();
      expect(await placeTodo(deps(answer(9999)), fromCall)).toBeNull();
      expect(await placeTodo(deps(answer(deck)), fromCall)).toBe(deck);
    });

    it("should place an item at the top and log why when Claude can't be reached or answers in prose", async () => {
      add("Deck");
      const log = vi.fn();
      const failing = { invoke: async () => Promise.reject(new Error("claude exited 1")) };
      const prose = { invoke: async () => ({ content: [{ type: "text", text: "Under the deck." }] }) };

      expect(await placeTodo({ model: failing, todos: () => todos.listTodos(), now: () => NOW, log }, fromCall)).toBeNull();
      expect(await placeTodo({ model: prose, todos: () => todos.listTodos(), now: () => NOW, log }, fromCall)).toBeNull();
      expect(log.mock.calls.map(([message]) => message)).toEqual([
        "Couldn't place the new TODO: claude exited 1",
        "Couldn't place the new TODO: Claude didn't say where the item goes.",
      ]);
    });

    it("should not ask Claude when there are no open TODOs to put it under", async () => {
      const model = { invoke: vi.fn() };

      expect(await placeTodo({ model, todos: () => todos.listTodos(), now: () => NOW, log: vi.fn() }, fromCall)).toBeNull();
      expect(model.invoke).not.toHaveBeenCalled();
    });

    it("should not offer items hidden by a reminder, or the items inside them", async () => {
      const waiting = add("Taxes");
      const inside = add("Find the 1099s", waiting);
      todos.setReminder(waiting, NOW + 86_400_000);
      const shown = add("Deck");
      const model = { invoke: vi.fn(async () => answer(inside)) };

      expect(await placeTodo({ model, todos: () => todos.listTodos(), now: () => NOW, log: vi.fn() }, fromCall)).toBeNull();
      const sent = JSON.stringify(model.invoke.mock.calls[0]);
      expect(sent).toContain(`${shown}. [Work] Deck`);
      expect(sent).not.toContain("Taxes");
    });
  });

  describe("describePlaces", () => {
    it("should describe each open item with the path of items above it", () => {
      const deck = add("AI deck");
      const slides = add("Slides", deck);
      const examples = add("Add **non-technical** examples", slides);

      const places = describePlaces(todos.listTodos());

      expect(places.find((place) => place.id === examples)).toEqual({ id: examples, section: "Work", path: ["AI deck", "Slides", "Add non-technical examples"] });
    });
  });

  describe("firstLine", () => {
    it("should give the first line as plain words", () => {
      expect(firstLine("\n- [ ] Read [the doc](https://x.com) by `Friday`\nmore")).toBe("Read the doc by Friday");
      expect(firstLine("Fix Truman\\'s *PR*")).toBe("Fix Truman's PR");
      expect(firstLine("x".repeat(300))).toHaveLength(120);
    });
  });

  describe("buildPlaceRequest", () => {
    it("should force the placing tool so the reply is always a number", () => {
      const request = buildPlaceRequest(fromCall, [{ id: 4, section: "Work", path: ["Deck"] }]) as { tool_choice: unknown };

      expect(request.tool_choice).toEqual({ type: "tool", name: "place_todo" });
    });
  });

  describe("readPlace", () => {
    it("should read only a number from the list, from the placing tool", () => {
      const places = [{ id: 4, section: "Work", path: ["Deck"] }];

      expect(readPlace(answer(4), places)).toBe(4);
      expect(readPlace(answer(5), places)).toBeNull();
      expect(() => readPlace(answer("4"), places)).toThrow(/didn't say/);
      expect(() => readPlace(answer(4, "other_tool"), places)).toThrow(/didn't say/);
    });
  });
});
