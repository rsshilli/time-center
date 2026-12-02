import type { Todo } from "../../shared/ipc";
import { REMINDER_CHECK_MS } from "../../shared/reminders";
import type { TodoAction } from "./todoIpc";
import type { TodoStore } from "./TodoStore";

/**
 * The menu entry that opens the "Remind me later" popup. It needs nothing set up, so it's always available.
 * @returns The action.
 */
export function remindAction(): TodoAction {
  return {
    id: "remind",
    label: "Remind me later…",
    dialog: "remind",
    unavailable: () => null,
    run: () => Promise.reject(new Error("Reminders are set from the popup.")),
  };
}

/** What the watch needs: the list, a way to tell you, and the clock. */
export interface ReminderWatchDependencies {
  store: Pick<TodoStore, "bringBackDue">;
  /** Shows the Mac notification for an item that's back. */
  notify(todo: Todo): void;
  /** Writes down a failure, so a broken check isn't silent. */
  log(message: string): void;
  now(): number;
}

/**
 * Brings back TODOs whose "Remind me later" time has come: each returns to the top of its section and a Mac
 * notification says so. Runs at start (catching any that came due while the app was closed) and every
 * REMINDER_CHECK_MS after; the store clears each reminder as it brings the item back, so each shows once.
 */
export class ReminderWatch {
  private timer: ReturnType<typeof setInterval> | null = null;

  /** @param deps The list, the notifier and the clock. */
  constructor(private readonly deps: ReminderWatchDependencies) {}

  /** Checks now, then every REMINDER_CHECK_MS. */
  start(): void {
    this.checkNow();
    this.timer = setInterval(() => this.checkNow(), REMINDER_CHECK_MS);
  }

  /** Stops checking. */
  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Brings back the items that are due and tells you about each.
   * @returns The items brought back.
   */
  checkNow(): Todo[] {
    try {
      const due = this.deps.store.bringBackDue(this.deps.now());
      for (const todo of due) {
        // Each on its own, so one failed notice doesn't silence the rest (their reminders are already cleared).
        try {
          this.deps.notify(todo);
        } catch (error) {
          this.deps.log(`Showing the reminder for TODO ${todo.id} failed: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
      return due;
    } catch (error) {
      this.deps.log(`Checking reminders failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    }
  }
}
