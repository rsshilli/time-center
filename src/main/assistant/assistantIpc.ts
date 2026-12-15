import { ipcMain } from "electron";
import { assertAssistantModel, assertSchedule, nextRunTime } from "../../shared/assistant";
import { ATTACHMENT_FILE, assertNewAttachments } from "../../shared/attachments";
import { BOT_NAME_SETTING, assertBotName, readBotName } from "../../shared/botName";
import { IPC } from "../../shared/ipc";
import { assertRowId } from "../ipcHandlers";
import type { Store } from "../store/Store";
import type { AssistantStore } from "./AssistantStore";
import { AlwaysCommands } from "./alwaysCommands";
import type { AttachmentStore } from "./AttachmentStore";
import type { RyanBot } from "./RyanBot";

/** What RyanBot's requests are answered from. */
export interface AssistantIpcDependencies {
  bot: RyanBot;
  store: AssistantStore;
  /** Tells the window the task list changed. */
  onTasksChanged(): void;
  /** Runs the due tasks now. */
  runDueTasks(): void;
  /** Runs a check-in in the main chat now. */
  checkInNow(): Promise<void>;
  /** Where the assistant's name is saved. */
  settings: Pick<Store, "getSetting" | "setSetting">;
  /** Tells the window and the tray the name changed. */
  onNameChanged(name: string): void;
  /** The files attached to messages. */
  attachments: Pick<AttachmentStore, "saveAll" | "read" | "path" | "remove">;
  /** Opens a file in the Mac's app for it. */
  openPath(path: string): Promise<string>;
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
  ipcMain.handle(IPC.sendAssistantMessage, (_event, id: unknown, text: unknown, files: unknown) => {
    const conversationId = id === null ? null : assertRowId(id);
    const saved = deps.attachments.saveAll(assertNewAttachments(files));
    try {
      return bot.send(conversationId, text, {}, saved).conversationId;
    } catch (error) {
      deps.attachments.remove(saved.map((attachment) => attachment.file));
      throw error;
    }
  });
  ipcMain.handle(IPC.getAssistantAttachment, (_event, file: unknown) => new Uint8Array(deps.attachments.read(assertAttachmentFile(file))));
  ipcMain.handle(IPC.openAssistantAttachment, async (_event, file: unknown) => {
    const problem = await deps.openPath(deps.attachments.path(assertAttachmentFile(file)));
    if (problem) {
      throw new Error(problem);
    }
  });
  ipcMain.handle(IPC.deleteAssistantConversation, (_event, id: unknown) => bot.delete(assertRowId(id)));
  ipcMain.handle(IPC.setAssistantYolo, (_event, id: unknown, yolo: unknown) => bot.setYolo(assertRowId(id), yolo === true));
  ipcMain.handle(IPC.setAssistantModel, (_event, id: unknown, model: unknown) => bot.setModel(assertRowId(id), assertAssistantModel(model)));
  ipcMain.handle(IPC.renameAssistantConversation, (_event, id: unknown, title: unknown) => bot.rename(assertRowId(id), title));
  ipcMain.handle(IPC.setAssistantPinned, (_event, id: unknown, pinned: unknown) => bot.setPinned(assertRowId(id), pinned === true));
  ipcMain.handle(IPC.getMainAssistantChat, () => bot.mainChat());
  ipcMain.handle(IPC.markAssistantChatSeen, (_event, id: unknown) => bot.markSeen(assertRowId(id)));
  ipcMain.handle(IPC.branchAssistantReply, (_event, id: unknown, messageId: unknown) => bot.branch(assertRowId(id), assertRowId(messageId)));
  ipcMain.handle(IPC.runAssistantCheckIn, () => deps.checkInNow());
  ipcMain.handle(IPC.reactToAssistantMessage, (_event, id: unknown, messageId: unknown, emoji: unknown) =>
    bot.react(assertRowId(id), assertRowId(messageId), emoji),
  );
  ipcMain.handle(IPC.undoAssistantStep, (_event, messageId: unknown, index: unknown) => {
    if (typeof index !== "number" || !Number.isInteger(index) || index < 0) {
      throw new Error(`Not a step: ${String(index)}`);
    }
    bot.undo(assertRowId(messageId), index);
  });
  ipcMain.handle(IPC.approveAssistantCard, (_event, id: unknown, text: unknown, always: unknown) => bot.approve(assertRowId(id), text, always === true));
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
  const alwaysCommands = new AlwaysCommands(deps.settings);
  ipcMain.handle(IPC.listAlwaysCommands, () => alwaysCommands.list());
  ipcMain.handle(IPC.removeAlwaysCommand, (_event, rule: unknown) => {
    if (typeof rule !== "string") {
      throw new Error("Pick a command to remove.");
    }
    return alwaysCommands.remove(rule);
  });
  ipcMain.handle(IPC.getBotName, () => readBotName(deps.settings.getSetting(BOT_NAME_SETTING)));
  ipcMain.handle(IPC.setBotName, (_event, input: unknown) => {
    const name = assertBotName(input);
    deps.settings.setSetting(BOT_NAME_SETTING, name);
    deps.onNameChanged(name);
    return name;
  });
}

/**
 * Checks an attachment's name from the window, so it can only name a file in the attachments folder.
 * @param file What came from the window.
 * @returns The name.
 */
function assertAttachmentFile(file: unknown): string {
  if (typeof file !== "string" || !ATTACHMENT_FILE.test(file)) {
    throw new Error("That isn't an attachment.");
  }
  return file;
}
