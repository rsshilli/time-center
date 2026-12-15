import { MAX_TODO_CHARS } from "../../src/shared/ipc";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";
import { type TodoAction, addPlaced, assertLayout, assertNewTodo, assertReminder, describeActions, recordSent, runTodoAction } from "../../src/main/todos/todoIpc";

const NOW = new Date(2026, 10, 10, 9).getTime();

describe("todoIpc", () => {
  let store: Store;
  let todos: TodoStore;

  beforeEach(() => {
    store = new Store(":memory:");
    todos = new TodoStore(store.db);
  });

  afterEach(() => {
    store.close();
  });

  /** An action that sends every item to "X-1". */
  const action = (unavailable: string | null): TodoAction => ({
    id: "jira",
    label: "Make a Jira ticket",
    unavailable: () => unavailable,
    run: vi.fn(async () => ({ action: "ignored", label: "X-1", url: "https://x/X-1" })),
  });

  it("should run an action on an item and record where it went, under the action's own id", async () => {
    const id = todos.addTodo({ markdown: "a", section: "work", source: null }, NOW);
    const jira = action(null);

    await runTodoAction({ store: todos, actions: [jira], now: () => NOW }, id, "jira");

    expect(jira.run).toHaveBeenCalledWith(expect.objectContaining({ id, markdown: "a" }));
    expect(todos.getTodo(id)?.sent).toEqual([{ action: "jira", label: "X-1", url: "https://x/X-1", at: NOW }]);
  });

  it("should refuse an unknown action, one that isn't set up, or a deleted item, without running anything", async () => {
    const id = todos.addTodo({ markdown: "a", section: "work", source: null }, NOW);
    const notReady = action("Set up Jira in Settings first.");
    const deps = { store: todos, actions: [notReady], now: () => NOW };

    await expect(runTodoAction(deps, id, "slack")).rejects.toThrow(/isn't something/);
    await expect(runTodoAction(deps, id, "jira")).rejects.toThrow(/Set up Jira/);
    await expect(runTodoAction({ ...deps, actions: [action(null)] }, 999, "jira")).rejects.toThrow(/no longer on your list/);
    expect(notReady.run).not.toHaveBeenCalled();
  });

  it("should describe each action for the menu, saying which open a popup", () => {
    expect(describeActions([action("Set up Jira in Settings first."), { ...action(null), id: "jira-popup", dialog: "qbdcode" }])).toEqual([
      { id: "jira", label: "Make a Jira ticket", unavailable: "Set up Jira in Settings first.", dialog: null },
      { id: "jira-popup", label: "Make a Jira ticket", unavailable: null, dialog: "qbdcode" },
    ]);
  });

  it("should never run a popup action straight from the menu", async () => {
    const id = todos.addTodo({ markdown: "a", section: "work", source: null }, NOW);
    const popup = { ...action(null), dialog: "qbdcode" as const };

    await expect(runTodoAction({ store: todos, actions: [popup], now: () => NOW }, id, "jira")).rejects.toThrow(/isn't something/);
    expect(popup.run).not.toHaveBeenCalled();
  });

  it("should record what a popup sent on the item under the popup's action, or refuse a deleted item", async () => {
    const id = todos.addTodo({ markdown: "a", section: "work", source: null }, NOW);
    const send = vi.fn(async () => ({ action: "ignored", label: "QI-5", url: "https://x/QI-5" }));

    await recordSent({ store: todos, now: () => NOW }, id, "jira", send);

    expect(send).toHaveBeenCalledWith(expect.objectContaining({ id }));
    expect(todos.getTodo(id)?.sent).toEqual([{ action: "jira", label: "QI-5", url: "https://x/QI-5", at: NOW }]);
    await expect(recordSent({ store: todos, now: () => NOW }, 999, "jira", send)).rejects.toThrow(/no longer on your list/);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("should accept a new item with or without a call, and refuse one too long, with a bad call or no section", () => {
    expect(assertNewTodo({ markdown: "a", section: "personal" })).toEqual({ markdown: "a", section: "personal", source: null, parentId: null });
    expect(assertNewTodo({ markdown: "a", section: "work", source: { recordingId: 3, title: "Sync", saidAt: NOW } })).toEqual({
      markdown: "a",
      section: "work",
      source: { recordingId: 3, title: "Sync", saidAt: NOW },
      parentId: null,
    });
    expect(assertNewTodo({ markdown: "a", section: "work", parentId: 7 }).parentId).toBe(7);
    expect(() => assertNewTodo({ markdown: "a", section: "work", parentId: "7" })).toThrow(/Not an id/);
    expect(() => assertNewTodo({ markdown: "x".repeat(MAX_TODO_CHARS + 1), section: "work" })).toThrow(/up to/);
    expect(() => assertNewTodo({ markdown: 3, section: "work" })).toThrow(/up to/);
    expect(() => assertNewTodo({ markdown: "a", section: "work", source: { recordingId: 3, saidAt: NOW } })).toThrow(/Not a call/);
    expect(() => assertNewTodo({ markdown: "a", section: "work", source: { recordingId: -1, title: "x", saidAt: NOW } })).toThrow();
    expect(() => assertNewTodo({ markdown: "a" })).toThrow(/Work or Personal/);
    expect(() => assertNewTodo({ markdown: "a", section: "hobby" })).toThrow(/Work or Personal/);
  });

  it("should add a placed item under the TODO Claude picked and name it", async () => {
    const deck = todos.addTodo({ markdown: "**AI** deck", section: "personal", source: null }, NOW);

    const placed = await addPlaced({ store: todos, place: async () => deck, now: () => NOW }, { markdown: "Add examples", section: "work", source: null });

    expect(placed.under).toBe("AI deck");
    expect(placed.todos.find((todo) => todo.markdown === "Add examples")).toMatchObject({ parentId: deck, section: "personal" });
  });

  it("should add a placed item at the top when the TODO Claude picked was ticked meanwhile", async () => {
    const deck = todos.addTodo({ markdown: "Deck", section: "work", source: null }, NOW);
    const place = async () => {
      todos.setDone(deck, true, NOW);
      return deck;
    };

    const placed = await addPlaced({ store: todos, place, now: () => NOW }, { markdown: "Add examples", section: "work", source: null });

    expect(placed.under).toBeNull();
    expect(placed.todos.find((todo) => todo.markdown === "Add examples")).toMatchObject({ parentId: null, section: "work", doneAt: null });
  });
});

describe("assertReminder", () => {
  const now = new Date(2026, 11, 1, 9).getTime();

  it("should accept a future time or null, and refuse past, far-off or non-number times", () => {
    expect(assertReminder(now + 60_000, now)).toBe(now + 60_000);
    expect(assertReminder(null, now)).toBeNull();
    expect(() => assertReminder(now - 1, now)).toThrow(/future/);
    expect(() => assertReminder(now + 6 * 366 * 86_400_000, now)).toThrow(/five years/);
    expect(() => assertReminder("tomorrow", now)).toThrow(/future/);
    expect(() => assertReminder(Number.NaN, now)).toThrow(/future/);
  });
});

describe("assertLayout", () => {
  it("should accept both sections' places and refuse a missing section, a bad id or a bad parent", () => {
    const layout = { work: [{ id: 1, parentId: null }, { id: 2, parentId: 1 }], personal: [{ id: 3, parentId: null }] };
    expect(assertLayout(layout)).toEqual(layout);
    expect(() => assertLayout({ work: [{ id: 1, parentId: null }] })).toThrow(/Not a list/);
    expect(() => assertLayout([1, 2])).toThrow(/Not a list/);
    expect(() => assertLayout({ work: [1], personal: [] })).toThrow(/Not an id/);
    expect(() => assertLayout({ work: [{ id: 1, parentId: "x" }], personal: [] })).toThrow(/Not an id/);
  });
});
