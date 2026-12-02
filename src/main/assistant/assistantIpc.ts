import { ipcMain } from "electron";
import { assertSchedule, nextRunTime } from "../../shared/assistant";
import { BOT_NAME_SETTING, assertBotName, readBotName } from "../../shared/botName";
import { IPC } from "../../shared/ipc";
import { assertRowId } from "../ipcHandlers";
import type { Store } from "../store/Store";
import type { AssistantStore } from "./AssistantStore";
import type { RyanBot } from "./RyanBot";

/** What RyanBot's requests are answered from. */
export interface AssistantIpcDependencies {
  bot: RyanBot;
  store: AssistantStore;
  /** Tells the window the task list changed. */
  onTasksChanged(): void;
  /** Runs the due tasks now. */
  runDueTasks(): void;
  /** Where the assistant's name is saved. */
  settings: Pick<Store, "getSetting" | "setSetting">;
  /** Tells the window and the tray the name changed. */
  onNameChanged(name: string): void;
  now(): number;
}

/**
 * Answers the RyanBot tab's requests. Every id from the window is checked before it's used.
 * @param deps RyanBot and its store.
 */
export function registerAssistantIpc(deps: AssistantIpcDependencies): void {
  const { bot, store } = deps;
  ipcMain.handle(IPC.listAssistantConversations, () => bot.list());
  ipcMain.handle(IPC.getAssistantThread, (_event, id: unknown) => bot.thread(assertRowId(id)));
  ipcMain.handle(IPC.sendAssistantMessage, (_event, id: unknown, text: unknown) => {
    const sent = bot.send(id === null ? null : assertRowId(id), text);
    return sent.conversationId;
  });
  ipcMain.handle(IPC.deleteAssistantConversation, (_event, id: unknown) => bot.delete(assertRowId(id)));
  ipcMain.handle(IPC.undoAssistantStep, (_event, messageId: unknown, index: unknown) => {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      throw new Error(`Not a step: ${String(index)}`);
    }
    bot.undo(assertRowId(messageId), index);
  });
  ipcMain.handle(IPC.approveAssistantCard, (_event, id: unknown, text: unknown) => bot.approve(assertRowId(id), text));
  ipcMain.handle(IPC.declineAssistantCard, (_event, id: unknown) => bot.decline(assertRowId(id)));
  ipcMain.handle(IPC.listAssistantTasks, () => store.listTasks());
  ipcMain.handle(IPC.setAssistantTaskPaused, (_event, id: unknown, paused: unknown) => {
    const task = store.getTask(assertRowId(id));
    if (!task) {
      throw new Error("That task is gone.");
    }
    const resume = paused !== true;
    store.setPaused(task.id, !resume, resume ? nextRunTime(assertSchedule(task.schedule), deps.now()) : task.nextRunAt);
    deps.onTasksChanged();
    return store.listTasks();
  });
  ipcMain.handle(IPC.stopAssistantReply, (_event, id: unknown) => bot.stop(assertRowId(id)));
  ipcMain.handle(IPC.runAssistantTaskNow, (_event, id: unknown) => {
    const task = store.getTask(assertRowId(id));
    if (!task) {
      throw new Error("That task is gone.");
    }
    // Due now and unpaused; the run then sets its normal next time.
    store.setPaused(task.id, false, deps.now());
    deps.runDueTasks();
    deps.onTasksChanged();
    return store.listTasks();
  });
  ipcMain.handle(IPC.deleteAssistantTask, (_event, id: unknown) => {
    store.deleteTask(assertRowId(id));
    deps.onTasksChanged();
    return store.listTasks();
  });
  ipcMain.handle(IPC.getBotName, () => readBotName(deps.settings.getSetting(BOT_NAME_SETTING)));
  ipcMain.handle(IPC.setBotName, (_event, input: unknown) => {
    const name = assertBotName(input);
    deps.settings.setSetting(BOT_NAME_SETTING, name);
    deps.onNameChanged(name);
    return name;
  });
}
