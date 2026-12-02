import { Store } from "../../src/main/store/Store";
import { ReminderWatch, remindAction } from "../../src/main/todos/reminderWatch";
import { TodoStore } from "../../src/main/todos/TodoStore";

describe("remindAction", () => {
  it("should open the reminder popup and always be available, with no sign-in needed", () => {
    const action = remindAction();
    expect(action).toMatchObject({ id: "remind", label: "Remind me later…", dialog: "remind" });
    expect(action.unavailable()).toBeNull();
  });
});

describe("ReminderWatch", () => {
  const NOW = new Date(2026, 11, 1, 9).getTime();

  it("should tell you once about each item that comes due, and bring it back", () => {
    const store = new Store(":memory:");
    const todos = new TodoStore(store.db);
    const id = todos.addTodo({ markdown: "Call Julia", section: "work", source: null }, NOW);
    todos.setReminder(id, NOW + 60_000);
    let now = NOW;
    const notify = vi.fn();
    const watch = new ReminderWatch({ store: todos, notify, log: vi.fn(), now: () => now });

    watch.checkNow();
    expect(notify).not.toHaveBeenCalled();

    now = NOW + 60_000;
    watch.checkNow();
    watch.checkNow();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0][0]).toMatchObject({ id, markdown: "Call Julia", remindAt: null });
    store.close();
  });

  it("should still tell you about the other items when one notice fails", () => {
    const store = new Store(":memory:");
    const todos = new TodoStore(store.db);
    for (const markdown of ["First", "Second"]) {
      todos.setReminder(todos.addTodo({ markdown, section: "work", source: null }, NOW), NOW + 1);
    }
    const log = vi.fn();
    let calls = 0;
    const notify = vi.fn(() => {
      calls += 1;
      if (calls === 1) {
        throw new Error("no notification centre");
      }
    });
    new ReminderWatch({ store: todos, notify, log, now: () => NOW + 1 }).checkNow();
    expect(notify).toHaveBeenCalledTimes(2);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("no notification centre"));
    store.close();
  });

  it("should write down a failed check instead of throwing", () => {
    const log = vi.fn();
    const watch = new ReminderWatch({
      store: {
        bringBackDue: () => {
          throw new Error("database is locked");
        },
      },
      notify: vi.fn(),
      log,
      now: () => NOW,
    });
    expect(watch.checkNow()).toEqual([]);
    expect(log).toHaveBeenCalledWith("Checking reminders failed: database is locked");
  });
});
