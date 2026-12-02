import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import { TaskRunner, type TaskRunnerDeps } from "../../src/main/assistant/TaskRunner";
import { Store } from "../../src/main/store/Store";
import type { TaskSchedule } from "../../src/shared/assistant";

/** Monday 2026-11-30, 17:05 local: five minutes after a 17:00 weekday task was due. */
const NOW = new Date(2026, 10, 30, 17, 5).getTime();
const WEEKDAYS_5PM: TaskSchedule = { kind: "weekdays", time: "17:00", weekday: null, date: null };

describe("TaskRunner", () => {
  let store: Store;
  let assistant: AssistantStore;
  let send: Mock<TaskRunnerDeps["bot"]["send"]>;
  let notify: Mock<TaskRunnerDeps["notify"]>;
  let runner: TaskRunner;
  let nextConversation: number;

  beforeEach(() => {
    store = new Store(":memory:");
    assistant = new AssistantStore(store.db);
    nextConversation = assistant.createConversation("End of day", NOW);
    send = vi.fn<TaskRunnerDeps["bot"]["send"]>((conversationId) => ({
      conversationId: conversationId ?? nextConversation,
      done: Promise.resolve({ text: "You spent 6 h on QI-12.", error: null, waiting: 1 }),
    }));
    notify = vi.fn<TaskRunnerDeps["notify"]>();
    runner = new TaskRunner({ store: assistant, bot: { send }, notify, log: () => {}, now: () => NOW });
  });

  afterEach(() => {
    store.close();
  });

  it("should send a due task to RyanBot, move it to its next time and show the answer", async () => {
    const id = assistant.addTask({ title: "End of day", prompt: "Sum up my day", schedule: WEEKDAYS_5PM }, new Date(2026, 10, 30, 17).getTime(), NOW);

    await runner.checkNow();

    expect(send).toHaveBeenCalledWith(null, 'Scheduled task "End of day": Sum up my day', { scheduled: true, taskId: id });
    expect(assistant.getTask(id)).toMatchObject({
      lastRunAt: NOW,
      nextRunAt: new Date(2026, 11, 1, 17).getTime(),
      conversationId: nextConversation,
    });
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ id }), nextConversation, "You spent 6 h on QI-12.", false, 1);
  });

  it("should run a task missed for days only once, then carry on from its normal time", async () => {
    const id = assistant.addTask({ title: "End of day", prompt: "Sum up", schedule: WEEKDAYS_5PM }, new Date(2026, 10, 25, 17).getTime(), NOW);

    await runner.checkNow();
    await runner.checkNow();

    expect(send).toHaveBeenCalledTimes(1);
    expect(assistant.getTask(id)?.nextRunAt).toBe(new Date(2026, 11, 1, 17).getTime());
  });

  it("should keep writing into the task's own conversation", async () => {
    const id = assistant.addTask({ title: "End of day", prompt: "Sum up", schedule: WEEKDAYS_5PM }, NOW - 1, NOW);
    assistant.recordRun(id, NOW - 86_400_000, NOW - 1, nextConversation);

    await runner.checkNow();

    expect(send.mock.calls[0][0]).toBe(nextConversation);
  });

  it("should finish a one-off after it runs", async () => {
    const once: TaskSchedule = { kind: "once", time: "17:00", weekday: null, date: "2026-11-30" };
    const id = assistant.addTask({ title: "Check", prompt: "Check the build", schedule: once }, new Date(2026, 10, 30, 17).getTime(), NOW);

    await runner.checkNow();

    expect(assistant.getTask(id)?.nextRunAt).toBeNull();
    expect(assistant.dueTasks(NOW + 86_400_000)).toEqual([]);
  });

  it("should wait for the next check when you're mid-reply in its conversation", async () => {
    send.mockImplementationOnce(() => {
      throw new Error("RyanBot is still answering in this chat.");
    });
    const id = assistant.addTask({ title: "End of day", prompt: "Sum up", schedule: WEEKDAYS_5PM }, NOW - 1, NOW);

    await runner.checkNow();
    expect(assistant.getTask(id)?.lastRunAt).toBeNull();

    await runner.checkNow();
    expect(assistant.getTask(id)?.lastRunAt).toBe(NOW);
  });

  it("should leave paused tasks alone and report a failed answer as failed", async () => {
    const paused = assistant.addTask({ title: "Paused", prompt: "x", schedule: WEEKDAYS_5PM }, NOW - 1, NOW);
    assistant.setPaused(paused, true, null);
    assistant.addTask({ title: "Live", prompt: "y", schedule: WEEKDAYS_5PM }, NOW - 1, NOW);
    send.mockImplementationOnce(() => ({ conversationId: nextConversation, done: Promise.resolve({ text: "", error: "Claude said: down", waiting: 0 }) }));

    await runner.checkNow();

    expect(send).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0].slice(2)).toEqual(["Claude said: down", true, 0]);
  });
});
