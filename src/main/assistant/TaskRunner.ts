import { type AssistantTask, nextRunTime } from "../../shared/assistant";
import type { AssistantStore } from "./AssistantStore";
import type { RyanBot } from "./RyanBot";

/** How often due tasks are looked for. */
export const TASK_CHECK_MS = 60_000;

/** What the runner needs, injected for tests. */
export interface TaskRunnerDeps {
  store: Pick<AssistantStore, "dueTasks" | "recordRun" | "getConversation">;
  bot: Pick<RyanBot, "send">;
  /** Shows the answer as a Mac notification, saying when cards wait for your OK; clicking it opens the conversation. */
  notify(task: AssistantTask, conversationId: number, text: string, failed: boolean, waiting: number): void;
  log(message: string): void;
  now(): number;
}

/**
 * Runs RyanBot's scheduled tasks: each due one is sent to RyanBot in its own conversation, and the answer pops
 * up as a notification. A run missed while the Mac was asleep or the app was closed happens once, as soon as
 * it can, then the task carries on from its normal next time (missed runs never pile up).
 */
export class TaskRunner {
  private timer: ReturnType<typeof setInterval> | null = null;

  /** @param deps The store, RyanBot and the notifier. */
  constructor(private readonly deps: TaskRunnerDeps) {}

  /** Looks now, then every minute. */
  start(): void {
    void this.checkNow();
    this.timer = setInterval(() => void this.checkNow(), TASK_CHECK_MS);
  }

  /** Stops looking. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Starts every due task.
   * @returns When their answers are in.
   */
  async checkNow(): Promise<void> {
    let due: AssistantTask[];
    try {
      due = this.deps.store.dueTasks(this.deps.now());
    } catch (error) {
      this.deps.log(`couldn't read scheduled tasks: ${String(error)}`);
      return;
    }
    await Promise.all(due.map((task) => this.run(task)));
  }

  /**
   * Runs one task. Its next time is saved before RyanBot answers, so a slow answer can't make it run twice. When
   * you're mid-reply in the same conversation it waits for the next check.
   * @param task The task.
   */
  private async run(task: AssistantTask): Promise<void> {
    const now = this.deps.now();
    const existing = task.conversationId !== null && this.deps.store.getConversation(task.conversationId) ? task.conversationId : null;
    let sent;
    try {
      sent = this.deps.bot.send(existing, `Scheduled task "${task.title}": ${task.prompt}`, { scheduled: true, taskId: task.id });
    } catch (error) {
      this.deps.log(`task ${task.id} waits: ${error instanceof Error ? error.message : String(error)}`);
      return;
    }
    this.deps.store.recordRun(task.id, now, nextRunTime(task.schedule, now), sent.conversationId);
    const answer = await sent.done;
    try {
      this.deps.notify(task, sent.conversationId, answer.error ?? answer.text, answer.error !== null, answer.waiting);
    } catch (error) {
      this.deps.log(`couldn't show task ${task.id}'s notification: ${String(error)}`);
    }
  }
}
