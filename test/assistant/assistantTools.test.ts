import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import { runTool, TOOLS, type ToolDeps } from "../../src/main/assistant/assistantTools";
import { Store } from "../../src/main/store/Store";
import { TodoStore } from "../../src/main/todos/TodoStore";

const NOW = new Date(2026, 11, 1, 9).getTime();

describe("runTool", () => {
  let store: Store;
  let todos: TodoStore;
  let assistant: AssistantStore;
  let deps: ToolDeps;
  let periods: { from: number; to: number }[];

  beforeEach(() => {
    store = new Store(":memory:");
    todos = new TodoStore(store.db);
    assistant = new AssistantStore(store.db);
    periods = [];
    deps = {
      todos,
      tasks: assistant,
      workLog: async (period) => {
        periods.push(period);
        return "<work_log/>";
      },
      askCalls: async (request) => ({
        id: 1,
        askedAt: NOW,
        question: request.question,
        scope: request.scope,
        sources: [{ recordingId: 3, start: NOW, title: "Merck sync" }],
        note: null,
        answer: "They asked for the CAPA.",
        error: null,
        todos: [],
      }),
      meetings: () => [
        { eventId: "e", title: "Standup", start: NOW, end: NOW + 900_000, response: "accepted", provider: null, joinUrl: null, seriesId: "e", attendees: [{ email: "a@x.com", name: "Ann" }], type: "Internal" },
        { eventId: "d", title: "Declined", start: NOW, end: NOW + 900_000, response: "declined", provider: null, joinUrl: null, seriesId: "d", attendees: [], type: null },
      ],
      sprintTickets: async () => ({ tickets: [], sprints: [], problem: "Jira isn't set up" }),
      ticketMoves: async () => [
        { id: "11", status: "In Testing / Development", statusCategory: "indeterminate" },
        { id: "21", status: "Code Review", statusCategory: "indeterminate" },
      ],
      findChat: async () => [],
      chatUnavailable: () => null,
      readChat: async (request) => `read ${request.with} ${request.days} ${request.limit}`,
      now: () => NOW,
    };
  });

  afterEach(() => {
    store.close();
  });

  /** Adds a TODO and returns its id. */
  const add = (markdown: string) => todos.addTodo({ markdown, section: "work", source: null }, NOW);

  it("should offer each tool it can run", async () => {
    for (const tool of TOOLS) {
      const outcome = await runTool(deps, tool.name, {});
      expect(outcome.result).not.toMatch(/no tool called/);
    }
  });

  it("should list TODOs with their ids and mark hidden ones", async () => {
    const shown = add("Call Jane");
    const hidden = add("Renew passport");
    todos.setReminder(hidden, new Date(2026, 11, 8, 9).getTime());

    const outcome = await runTool(deps, "list_todos", {});

    expect(outcome.result).toContain(`- #${shown} Call Jane`);
    expect(outcome.result).toMatch(new RegExp(`#${hidden} \\[hidden until Tue, Dec 8.*\\] Renew passport`));
  });

  it("should list TODOs as a tree, each inside item indented under its parent", async () => {
    const deck = add("AI deck");
    const slide = todos.addTodo({ markdown: "Add a slide", section: "work", source: null, parentId: deck }, NOW);

    const outcome = await runTool(deps, "list_todos", {});

    expect(outcome.result).toContain(`- #${deck} AI deck\n  - #${slide} Add a slide`);
  });

  it("should mark TODOs hidden with the item they're inside, and say how many went with a ticked project", async () => {
    const deck = add("AI deck");
    const inside = todos.addTodo({ markdown: "Add a slide", section: "work", source: null, parentId: deck }, NOW);
    todos.setReminder(deck, new Date(2026, 11, 8, 9).getTime());

    expect((await runTool(deps, "list_todos", {})).result).toContain(`  - #${inside} [hidden with the item it's inside] Add a slide`);
    todos.setReminder(deck, null);
    const ticked = await runTool(deps, "complete_todo", { id: deck, done: true });
    expect(ticked.result).toBe(`Marked TODO #${deck} done with 1 item inside it.`);
    expect((await runTool(deps, "list_todos", { include_done: true })).result).toMatch(new RegExp(`- #${deck} \\[done [^\\]]+\\] AI deck\\n  - #${inside} \\[done`));
  });

  it("should add a TODO inside another, taking its section, and refuse a done one", async () => {
    const trip = todos.addTodo({ markdown: "Plan the trip", section: "personal", source: null }, NOW);

    const outcome = await runTool(deps, "add_todo", { text: "Book flights", section: "work", under: trip });

    expect(outcome.isError).toBe(false);
    expect(outcome.result).toContain(`inside #${trip} Plan the trip`);
    expect(todos.listTodos().find((todo) => todo.markdown === "Book flights")).toMatchObject({ parentId: trip, section: "personal" });
    todos.setDone(trip, true, NOW);
    expect((await runTool(deps, "add_todo", { text: "Pack", section: "work", under: trip })).result).toMatch(/is done/);
    const later = add("Taxes");
    todos.setReminder(later, new Date(2026, 11, 8, 9).getTime());
    expect((await runTool(deps, "add_todo", { text: "Find 1099s", section: "work", under: later })).result).toMatch(/is hidden/);
  });

  it("should set a reminder from a local time, and refuse one in the past or on a done TODO", async () => {
    const id = add("Renew passport");

    const set = await runTool(deps, "remind_todo", { id, at: "2026-12-08T09:30" });
    expect(set.isError).toBe(false);
    expect(todos.getTodo(id)?.remindAt).toBe(new Date(2026, 11, 8, 9, 30).getTime());
    expect(set.step?.undo).toEqual({ kind: "set-reminder", id, at: null });

    expect((await runTool(deps, "remind_todo", { id, at: "2026-11-01T09:00" })).isError).toBe(true);
    todos.setDone(id, true, NOW);
    expect((await runTool(deps, "remind_todo", { id, at: "2026-12-09T09:00" })).result).toMatch(/is done/);
  });

  it("should not change a TODO that's already in the asked state", async () => {
    const id = add("Call Jane");
    todos.setDone(id, true, NOW);
    const outcome = await runTool(deps, "complete_todo", { id, done: true });
    expect(outcome.step).toBeNull();
    expect(outcome.result).toMatch(/already done/);
  });

  it("should answer a missing TODO with an error RyanBot can read", async () => {
    const outcome = await runTool(deps, "edit_todo", { id: 999, text: "x" });
    expect(outcome).toMatchObject({ isError: true, step: null });
    expect(outcome.result).toMatch(/no TODO #999/);
  });

  it("should read a stretch of days as local midnights, including the last day", async () => {
    await runTool(deps, "work_log", { from: "2026-11-24", to: "2026-11-30" });
    expect(periods).toEqual([{ from: new Date(2026, 10, 24).getTime(), to: new Date(2026, 11, 1).getTime() }]);
    expect((await runTool(deps, "work_log", { from: "2026-01-01", to: "2026-03-01" })).result).toMatch(/at most 32 days/);
    expect((await runTool(deps, "work_log", { from: "2026-11-30", to: "2026-11-24" })).result).toMatch(/ends before/);
  });

  it("should propose a ticket move only to a status the ticket can reach", async () => {
    const outcome = await runTool(deps, "move_ticket", { key: "qi-12", status: "code review" });
    expect(outcome.approval).toEqual({ kind: "move-ticket", title: "Move QI-12 to Code Review", text: null, payload: { key: "QI-12", moveId: "21", status: "Code Review" } });
    expect(outcome.result).toMatch(/NOT done yet/);

    const wrong = await runTool(deps, "move_ticket", { key: "QI-12", status: "Released" });
    expect(wrong.approval).toBeNull();
    expect(wrong.result).toBe("QI-12 can move to: In Testing / Development, Code Review.");
  });

  it("should not propose a Chat message to someone who can't be found, or when Chat isn't set up", async () => {
    expect((await runTool(deps, "send_chat_message", { to: "Nobody", message: "Hi" })).result).toMatch(/No one/);
    deps.chatUnavailable = () => "Sign in first.";
    expect((await runTool(deps, "send_chat_message", { to: "Jane", message: "Hi" })).result).toMatch(/Sign in first/);
  });

  it("should read a Chat conversation with sensible defaults, and pass on why it can't", async () => {
    expect(await runTool(deps, "read_chat", { with: "Nate" })).toMatchObject({ result: "read Nate 14 60", isError: false, step: null, approval: null });
    expect((await runTool(deps, "read_chat", { with: "Nate", days: 3, limit: 10 })).result).toBe("read Nate 3 10");
    expect((await runTool(deps, "read_chat", {})).result).toBe("read null 14 60");
    deps.readChat = async () => {
      throw new Error("Google Chat isn't set up: Sign in first.");
    };
    expect(await runTool(deps, "read_chat", { with: "Nate" })).toMatchObject({ isError: true, result: expect.stringMatching(/Sign in first/) });
  });

  it("should schedule a task with its first run, and refuse a one-off in the past", async () => {
    const outcome = await runTool(deps, "schedule_task", { title: "End of day", prompt: "Sum up my day", kind: "weekdays", time: "17:00" });
    expect(outcome.isError).toBe(false);
    const [task] = assistant.listTasks();
    expect(task).toMatchObject({ title: "End of day", nextRunAt: new Date(2026, 11, 1, 17).getTime() });
    expect(outcome.step?.undo).toEqual({ kind: "delete-task", id: task.id });

    const past = await runTool(deps, "schedule_task", { title: "Old", prompt: "x", kind: "once", time: "08:00", date: "2026-12-01" });
    expect(past.result).toMatch(/already passed/);
  });

  it("should list meetings without declined ones, and pass on call answers with the calls read", async () => {
    const meetings = await runTool(deps, "list_meetings", { from: "2026-12-01", to: "2026-12-01" });
    expect(meetings.result).toContain("[Internal] Standup — with Ann");
    expect(meetings.result).not.toContain("Declined");

    const calls = await runTool(deps, "ask_calls", { question: "What did Merck ask for?" });
    expect(calls.result).toContain("They asked for the CAPA.");
    expect(calls.result).toContain("Calls read: Merck sync");
    expect((await runTool(deps, "sprint_tickets", {})).result).toBe("Jira couldn't be read: Jira isn't set up");
  });
});
