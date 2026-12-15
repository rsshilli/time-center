import { RecordingStore } from "../../src/main/recording/RecordingStore";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";
import type { TodoSection } from "../../src/shared/ipc";

const NOW = new Date(2026, 10, 10, 9).getTime();
const MIN = 60_000;

describe("TodoStore", () => {
  let store: Store;
  let todos: TodoStore;

  beforeEach(() => {
    store = new Store(":memory:");
    todos = new TodoStore(store.db);
  });

  afterEach(() => {
    store.close();
  });

  /** The list's text, in order. */
  const texts = () => todos.listTodos().map((todo) => todo.markdown);

  /** Adds an item with no call behind it. */
  const add = (markdown: string, section: TodoSection = "work", at = NOW) => todos.addTodo({ markdown, section, source: null }, at);

  /** The items still to do in one section, in order. */
  const inSection = (section: TodoSection) =>
    todos
      .listTodos()
      .filter((todo) => todo.doneAt === null && todo.section === section)
      .map((todo) => todo.markdown);

  /** A layout section with every item at the top level. */
  const top = (...ids: number[]) => ids.map((id) => ({ id, parentId: null }));

  it("should add each new item at the top and keep its text, section and time", () => {
    add("First");
    const id = add("**Second**", "personal", NOW + MIN);

    expect(texts()).toEqual(["**Second**", "First"]);
    expect(todos.getTodo(id)).toEqual({ id, markdown: "**Second**", section: "personal", parentId: null, createdAt: NOW + MIN, doneAt: null, source: null, sent: [], remindAt: null });
  });

  it("should add an item as the first one under another, in that item's section, and refuse a done or missing parent", () => {
    const project = add("Project", "personal");
    const older = todos.addTodo({ markdown: "Older", section: "work", source: null, parentId: project }, NOW);
    const newer = todos.addTodo({ markdown: "Newer", section: "work", source: null, parentId: project }, NOW);

    expect(todos.getTodo(newer)).toEqual(expect.objectContaining({ parentId: project, section: "personal" }));
    expect(todos.listTodos().filter((todo) => todo.parentId === project).map((todo) => todo.id)).toEqual([newer, older]);
    todos.setDone(project, true, NOW);
    expect(() => todos.addTodo({ markdown: "x", section: "work", source: null, parentId: project }, NOW)).toThrow(/is done/);
    expect(() => todos.addTodo({ markdown: "x", section: "work", source: null, parentId: 999 }, NOW)).toThrow(/no longer/);
  });

  it("should save a dragged tree, and refuse one with an item before the item it's under or a parent in the other section", () => {
    const project = add("Project");
    const a = add("a");
    const b = add("b");

    todos.arrange({ work: [{ id: project, parentId: null }, { id: b, parentId: project }, { id: a, parentId: b }], personal: [] }, NOW);

    expect(todos.getTodo(b)?.parentId).toBe(project);
    expect(todos.getTodo(a)?.parentId).toBe(b);
    expect(() => todos.arrange({ work: [{ id: a, parentId: project }, { id: project, parentId: null }, { id: b, parentId: null }], personal: [] }, NOW)).toThrow(/changed/);
    expect(() => todos.arrange({ work: [{ id: project, parentId: null }, { id: b, parentId: null }], personal: [{ id: a, parentId: project }] }, NOW)).toThrow(/changed/);
  });

  it("should take everything still to do under an item to Done with it, and bring back only what went with it", () => {
    const project = add("Project");
    const finishedEarlier = todos.addTodo({ markdown: "Earlier", section: "work", source: null, parentId: project }, NOW);
    const step = todos.addTodo({ markdown: "Step", section: "work", source: null, parentId: project }, NOW);
    const inner = todos.addTodo({ markdown: "Inner", section: "work", source: null, parentId: step }, NOW);
    todos.setDone(finishedEarlier, true, NOW);

    todos.setDone(project, true, NOW + MIN);
    expect([project, step, inner].map((id) => todos.getTodo(id)?.doneAt)).toEqual([NOW + MIN, NOW + MIN, NOW + MIN]);
    expect(todos.getTodo(finishedEarlier)?.doneAt).toBe(NOW);

    todos.setDone(project, false, NOW + 2 * MIN);
    expect([project, step, inner].map((id) => todos.getTodo(id)?.doneAt)).toEqual([null, null, null]);
    expect(todos.getTodo(finishedEarlier)?.doneAt).toBe(NOW);
    expect(todos.getTodo(inner)?.parentId).toBe(step);
  });

  it("should keep the reminders of items ticked along with their project, and ignore ticking a done item again", () => {
    const project = add("Project");
    const waiting = todos.addTodo({ markdown: "Waiting", section: "work", source: null, parentId: project }, NOW);
    const step = todos.addTodo({ markdown: "Step", section: "work", source: null, parentId: project }, NOW);
    todos.setReminder(waiting, NOW + 60 * MIN);

    todos.setDone(project, true, NOW);
    todos.setDone(project, true, NOW + MIN);
    expect(todos.getTodo(project)?.doneAt).toBe(NOW);
    todos.setDone(project, false, NOW + 2 * MIN);

    expect(todos.getTodo(waiting)).toEqual(expect.objectContaining({ doneAt: null, remindAt: NOW + 60 * MIN }));
    expect(todos.getTodo(step)?.doneAt).toBeNull();
  });

  it("should bring a sub-item back at the top level when it's unticked while the item it was under is still done", () => {
    const project = add("Project");
    const step = todos.addTodo({ markdown: "Step", section: "work", source: null, parentId: project }, NOW);
    todos.setDone(project, true, NOW);

    todos.setDone(step, false, NOW + MIN);

    expect(todos.getTodo(step)).toEqual(expect.objectContaining({ doneAt: null, parentId: null }));
    expect(todos.getTodo(project)?.doneAt).toBe(NOW);
  });

  it("should move an item's sub-items up to its place when it's deleted", () => {
    const project = add("Project");
    const middle = todos.addTodo({ markdown: "Middle", section: "work", source: null, parentId: project }, NOW);
    const leaf = todos.addTodo({ markdown: "Leaf", section: "work", source: null, parentId: middle }, NOW);

    todos.deleteTodo(middle);

    expect(todos.getTodo(leaf)?.parentId).toBe(project);
  });

  it("should move items hidden by a reminder along with the branch they're in", () => {
    const project = add("Project");
    const waiting = todos.addTodo({ markdown: "Waiting", section: "work", source: null, parentId: project }, NOW);
    todos.setReminder(waiting, NOW + 60 * MIN);

    todos.arrange({ work: [], personal: top(project) }, NOW);
    expect(todos.getTodo(waiting)?.section).toBe("personal");

    todos.setReminder(waiting, null);
    expect(todos.getTodo(waiting)).toEqual(expect.objectContaining({ parentId: project, section: "personal", remindAt: null }));
  });

  it("should keep the call an item came from, and the title and time once the call is deleted", () => {
    const recordings = new RecordingStore(store.db);
    const recordingId = recordings.insertRecording(NOW, "/tmp/none");
    const id = todos.addTodo({ markdown: "Send the keys", section: "work", source: { recordingId, title: "Weekly sync", saidAt: NOW + MIN } }, NOW);
    expect(todos.getTodo(id)?.source).toEqual({ recordingId, title: "Weekly sync", saidAt: NOW + MIN });

    store.db.prepare("DELETE FROM recordings WHERE id = ?").run(recordingId);

    expect(todos.getTodo(id)?.source).toEqual({ recordingId: null, title: "Weekly sync", saidAt: NOW + MIN });
  });

  it("should put done items after the rest, most recently done first, and send an unticked item back to the top of its section", () => {
    const a = add("a", "personal");
    const b = add("b");
    add("c");
    todos.setDone(a, true, NOW + MIN);
    todos.setDone(b, true, NOW + 2 * MIN);
    expect(texts()).toEqual(["c", "b", "a"]);
    expect(todos.getTodo(b)?.doneAt).toBe(NOW + 2 * MIN);

    todos.setDone(a, false, NOW + 3 * MIN);

    expect(texts()).toEqual(["a", "c", "b"]);
    expect(todos.getTodo(a)).toEqual(expect.objectContaining({ doneAt: null, section: "personal" }));
  });

  it("should reorder the items still to do, and refuse an order that leaves one out or names a done one", () => {
    const a = add("a");
    const b = add("b");
    const c = add("c");
    const done = add("done");
    todos.setDone(done, true, NOW);

    todos.arrange({ work: top(a, c, b), personal: [] }, NOW);
    expect(texts()).toEqual(["a", "c", "b", "done"]);

    expect(() => todos.arrange({ work: top(a, b), personal: [] }, NOW)).toThrow(/list changed/);
    expect(() => todos.arrange({ work: top(a, b, c, done), personal: [] }, NOW)).toThrow(/list changed/);
    expect(() => todos.arrange({ work: top(a, a, b), personal: [] }, NOW)).toThrow(/list changed/);
    expect(() => todos.arrange({ work: top(a, b, c), personal: top(c) }, NOW)).toThrow(/list changed/);
    expect(texts()).toEqual(["a", "c", "b", "done"]);
  });

  it("should move an item into the other section at the place it was dropped", () => {
    const a = add("a");
    const b = add("b");
    const home = add("home", "personal");

    todos.arrange({ work: top(a), personal: top(home, b) }, NOW);

    expect(inSection("work")).toEqual(["a"]);
    expect(inSection("personal")).toEqual(["home", "b"]);
    expect(todos.getTodo(b)?.section).toBe("personal");
  });

  it("should put items made before sections existed in Work", () => {
    store.db.prepare("INSERT INTO todos (markdown, position, created_at) VALUES ('old', 0, ?)").run(new Date(NOW).toISOString());

    expect(todos.listTodos()[0].section).toBe("work");
  });

  it("should edit, delete and clear done items, and say when an item is gone", () => {
    const a = add("a");
    const b = add("b");
    todos.updateTodo(a, "a, edited");
    todos.setDone(b, true, NOW);
    todos.clearDone();
    expect(texts()).toEqual(["a, edited"]);

    todos.deleteTodo(a);

    expect(texts()).toEqual([]);
    expect(() => todos.updateTodo(a, "x")).toThrow(/no longer on your list/);
    expect(() => todos.setDone(a, true, NOW)).toThrow(/no longer on your list/);
    expect(() => todos.deleteTodo(a)).toThrow(/no longer on your list/);
  });

  it("should record each place an item was sent", () => {
    const id = add("a");
    todos.addSent(id, { action: "jira", label: "QI-1", url: "https://x/browse/QI-1", at: NOW });
    todos.addSent(id, { action: "jira", label: "QI-2", url: null, at: NOW + MIN });

    expect(todos.getTodo(id)?.sent.map((sent) => sent.label)).toEqual(["QI-1", "QI-2"]);
    // Sent to Cowork twice (the first one cancelled): one entry, the latest.
    todos.addSent(id, { action: "cowork", label: "Claude Cowork", url: "claude://cowork", at: NOW + 2 * MIN });
    todos.addSent(id, { action: "cowork", label: "Claude Cowork", url: "claude://cowork", at: NOW + 3 * MIN });
    expect(todos.getTodo(id)?.sent.map((sent) => [sent.label, sent.at])).toEqual([
      ["QI-1", NOW],
      ["QI-2", NOW + MIN],
      ["Claude Cowork", NOW + 3 * MIN],
    ]);
    expect(() => todos.addSent(999, { action: "jira", label: "QI-3", url: null, at: NOW })).toThrow(/no longer/);
  });

  it("should keep a reminder's time, and bring the item back to the top of its section only once it's due", () => {
    const later = add("Later");
    add("Middle");
    add("Top");
    todos.setReminder(later, NOW + 60 * MIN);
    expect(todos.getTodo(later)?.remindAt).toBe(NOW + 60 * MIN);

    expect(todos.bringBackDue(NOW + 59 * MIN)).toEqual([]);
    expect(todos.getTodo(later)?.remindAt).toBe(NOW + 60 * MIN);

    expect(todos.bringBackDue(NOW + 60 * MIN).map((todo) => [todo.markdown, todo.remindAt])).toEqual([["Later", null]]);
    expect(inSection("work")).toEqual(["Later", "Top", "Middle"]);
    expect(todos.bringBackDue(NOW + 61 * MIN)).toEqual([]);
  });

  it("should let a drag leave out items waiting on a reminder, but not items that are showing", () => {
    const hidden = add("Hidden");
    const a = add("A");
    const b = add("B");
    todos.setReminder(hidden, NOW + 60 * MIN);
    todos.arrange({ work: top(a, b), personal: [] }, NOW);
    expect(inSection("work").filter((text) => text !== "Hidden")).toEqual(["A", "B"]);
    expect(() => todos.arrange({ work: top(a), personal: [] }, NOW)).toThrow(/changed/);
  });

  it("should bring an item back now when its reminder is cleared, and refuse reminders on done or missing items", () => {
    const id = add("Snoozed");
    add("Other");
    todos.setReminder(id, NOW + 60 * MIN);
    todos.setReminder(id, null);
    expect(todos.getTodo(id)?.remindAt).toBeNull();
    expect(inSection("work")).toEqual(["Snoozed", "Other"]);

    todos.setDone(id, true, NOW);
    expect(() => todos.setReminder(id, NOW + MIN)).toThrow(/no longer/);
    expect(() => todos.setReminder(999, NOW + MIN)).toThrow(/no longer/);
  });

  it("should drop a reminder when its item is ticked done", () => {
    const id = add("Snoozed");
    todos.setReminder(id, NOW + 60 * MIN);
    todos.setDone(id, true, NOW);
    expect(todos.getTodo(id)?.remindAt).toBeNull();
    expect(todos.bringBackDue(NOW + 61 * MIN)).toEqual([]);
  });
});
