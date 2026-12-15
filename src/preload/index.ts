import { contextBridge, ipcRenderer } from "electron";
import { IPC, type TimeCenterApi } from "../shared/ipc";

/**
 * The only bridge between the sandboxed renderer and the main process: a fixed list of calls, each
 * forwarded over IPC. The renderer gets no direct access to Node or Electron.
 */
const api: TimeCenterApi = {
  logProblem: (source, message) => ipcRenderer.invoke(IPC.logProblem, source, message),
  getDay: (at, options) => ipcRenderer.invoke(IPC.getDay, at, options),
  getRange: (from, to, options) => ipcRenderer.invoke(IPC.getRange, from, to, options),
  getRules: () => ipcRenderer.invoke(IPC.getRules),
  saveRules: (rules) => ipcRenderer.invoke(IPC.saveRules, rules),
  getIgnoredApps: () => ipcRenderer.invoke(IPC.getIgnoredApps),
  saveIgnoredApps: (apps) => ipcRenderer.invoke(IPC.saveIgnoredApps, apps),
  getPermissions: () => ipcRenderer.invoke(IPC.getPermissions),
  requestPermission: (kind) => ipcRenderer.invoke(IPC.requestPermission, kind),
  openPermissionSettings: (kind) => ipcRenderer.invoke(IPC.openPermissionSettings, kind),
  getBackupStatus: () => ipcRenderer.invoke(IPC.getBackupStatus),
  saveBackupSettings: (input) => ipcRenderer.invoke(IPC.saveBackupSettings, input),
  runBackupNow: () => ipcRenderer.invoke(IPC.runBackupNow),
  restoreLatestBackup: () => ipcRenderer.invoke(IPC.restoreLatestBackup),
  getCalendarStatus: () => ipcRenderer.invoke(IPC.getCalendarStatus),
  chooseGoogleClient: () => ipcRenderer.invoke(IPC.chooseGoogleClient),
  signInToGoogle: () => ipcRenderer.invoke(IPC.signInToGoogle),
  signOutOfGoogle: () => ipcRenderer.invoke(IPC.signOutOfGoogle),
  setJoinMode: (mode) => ipcRenderer.invoke(IPC.setJoinMode, mode),
  skipMeeting: (eventId) => ipcRenderer.invoke(IPC.skipMeeting, eventId),
  joinMeetingNow: (eventId) => ipcRenderer.invoke(IPC.joinMeetingNow, eventId),
  setMeetingType: (eventId, type) => ipcRenderer.invoke(IPC.setMeetingType, eventId, type),
  getMeetingTypeStatus: () => ipcRenderer.invoke(IPC.getMeetingTypeStatus),
  sortMeetingsNow: () => ipcRenderer.invoke(IPC.sortMeetingsNow),
  addManualEntry: (entry) => ipcRenderer.invoke(IPC.addManualEntry, entry),
  deleteManualEntry: (id) => ipcRenderer.invoke(IPC.deleteManualEntry, id),
  copyScreenshot: (id) => ipcRenderer.invoke(IPC.copyScreenshot, id),
  copyChatPicture: (src) => ipcRenderer.invoke(IPC.copyChatPicture, src),
  getRecordings: (at) => ipcRenderer.invoke(IPC.getRecordings, at),
  showRecordingAudio: (id) => ipcRenderer.invoke(IPC.showRecordingAudio, id),
  askAboutCalls: (request) => ipcRenderer.invoke(IPC.askAboutCalls, request),
  getCallQuestions: () => ipcRenderer.invoke(IPC.getCallQuestions),
  scanActionItems: (recordingId) => ipcRenderer.invoke(IPC.scanActionItems, recordingId),
  catchUpOnCall: (recordingId, minutes) => ipcRenderer.invoke(IPC.catchUpOnCall, recordingId, minutes),
  dismissSuggestion: (suggestion) => ipcRenderer.invoke(IPC.dismissSuggestion, suggestion),
  restoreSuggestion: (suggestion) => ipcRenderer.invoke(IPC.restoreSuggestion, suggestion),
  getTodos: () => ipcRenderer.invoke(IPC.getTodos),
  addTodo: (todo) => ipcRenderer.invoke(IPC.addTodo, todo),
  addPlacedTodo: (todo) => ipcRenderer.invoke(IPC.addPlacedTodo, todo),
  updateTodo: (id, markdown) => ipcRenderer.invoke(IPC.updateTodo, id, markdown),
  setTodoDone: (id, done) => ipcRenderer.invoke(IPC.setTodoDone, id, done),
  arrangeTodos: (layout) => ipcRenderer.invoke(IPC.arrangeTodos, layout),
  deleteTodo: (id) => ipcRenderer.invoke(IPC.deleteTodo, id),
  clearDoneTodos: () => ipcRenderer.invoke(IPC.clearDoneTodos),
  remindTodo: (id, at) => ipcRenderer.invoke(IPC.remindTodo, id, at),
  getTodoActions: () => ipcRenderer.invoke(IPC.getTodoActions),
  runTodoAction: (id, actionId) => ipcRenderer.invoke(IPC.runTodoAction, id, actionId),
  getJiraSettings: () => ipcRenderer.invoke(IPC.getJiraSettings),
  saveJiraSettings: (input) => ipcRenderer.invoke(IPC.saveJiraSettings, input),
  getSprintTickets: () => ipcRenderer.invoke(IPC.getSprintTickets),
  listTicketMoves: (key) => ipcRenderer.invoke(IPC.listTicketMoves, key),
  moveTicket: (key, moveId) => ipcRenderer.invoke(IPC.moveTicket, key, moveId),
  prepareQbdcodeHandoff: (todoId) => ipcRenderer.invoke(IPC.prepareQbdcodeHandoff, todoId),
  sendToQbdcode: (todoId, worktreePath, text) => ipcRenderer.invoke(IPC.sendToQbdcode, todoId, worktreePath, text),
  chatTickets: (todoId) => ipcRenderer.invoke(IPC.chatTickets, todoId),
  draftChat: (todoId, ask) => ipcRenderer.invoke(IPC.draftChat, todoId, ask),
  findChatPeople: (query) => ipcRenderer.invoke(IPC.findChatPeople, query),
  sendChat: (todoId, destinationId, body, shownFirstTime) => ipcRenderer.invoke(IPC.sendChat, todoId, destinationId, body, shownFirstTime),
  getTicketSends: () => ipcRenderer.invoke(IPC.getTicketSends),
  getTicketWorktrees: () => ipcRenderer.invoke(IPC.getTicketWorktrees),
  sendTicketsToCowork: (keys) => ipcRenderer.invoke(IPC.sendTicketsToCowork, keys),
  prepareTicketsQbdcode: (keys) => ipcRenderer.invoke(IPC.prepareTicketsQbdcode, keys),
  sendTicketsToQbdcode: (keys, worktreePath, text) => ipcRenderer.invoke(IPC.sendTicketsToQbdcode, keys, worktreePath, text),
  nameSpeaker: (speakerId, name) => ipcRenderer.invoke(IPC.nameSpeaker, speakerId, name),
  setLineNotYou: (lineId, notYou) => ipcRenderer.invoke(IPC.setLineNotYou, lineId, notYou),
  getVoices: () => ipcRenderer.invoke(IPC.getVoices),
  renameVoice: (voiceId, name) => ipcRenderer.invoke(IPC.renameVoice, voiceId, name),
  forgetVoice: (voiceId) => ipcRenderer.invoke(IPC.forgetVoice, voiceId),
  listAssistantConversations: () => ipcRenderer.invoke(IPC.listAssistantConversations),
  getAssistantThread: (conversationId) => ipcRenderer.invoke(IPC.getAssistantThread, conversationId),
  sendAssistantMessage: (conversationId, text, files) => ipcRenderer.invoke(IPC.sendAssistantMessage, conversationId, text, files ?? []),
  deleteAssistantConversation: (conversationId) => ipcRenderer.invoke(IPC.deleteAssistantConversation, conversationId),
  setAssistantYolo: (conversationId, yolo) => ipcRenderer.invoke(IPC.setAssistantYolo, conversationId, yolo),
  setAssistantModel: (conversationId, model) => ipcRenderer.invoke(IPC.setAssistantModel, conversationId, model),
  renameAssistantConversation: (conversationId, title) => ipcRenderer.invoke(IPC.renameAssistantConversation, conversationId, title),
  setAssistantPinned: (conversationId, pinned) => ipcRenderer.invoke(IPC.setAssistantPinned, conversationId, pinned),
  getMainAssistantChat: () => ipcRenderer.invoke(IPC.getMainAssistantChat),
  markAssistantChatSeen: (conversationId) => ipcRenderer.invoke(IPC.markAssistantChatSeen, conversationId),
  branchAssistantReply: (conversationId, messageId) => ipcRenderer.invoke(IPC.branchAssistantReply, conversationId, messageId),
  runAssistantCheckIn: () => ipcRenderer.invoke(IPC.runAssistantCheckIn),
  reactToAssistantMessage: (conversationId, messageId, emoji) => ipcRenderer.invoke(IPC.reactToAssistantMessage, conversationId, messageId, emoji),
  undoAssistantStep: (messageId, index) => ipcRenderer.invoke(IPC.undoAssistantStep, messageId, index),
  approveAssistantCard: (approvalId, text, always) => ipcRenderer.invoke(IPC.approveAssistantCard, approvalId, text, always === true),
  listAlwaysCommands: () => ipcRenderer.invoke(IPC.listAlwaysCommands),
  removeAlwaysCommand: (rule) => ipcRenderer.invoke(IPC.removeAlwaysCommand, rule),
  declineAssistantCard: (approvalId) => ipcRenderer.invoke(IPC.declineAssistantCard, approvalId),
  listAssistantTasks: () => ipcRenderer.invoke(IPC.listAssistantTasks),
  setAssistantTaskPaused: (taskId, paused) => ipcRenderer.invoke(IPC.setAssistantTaskPaused, taskId, paused),
  deleteAssistantTask: (taskId) => ipcRenderer.invoke(IPC.deleteAssistantTask, taskId),
  stopAssistantReply: (conversationId) => ipcRenderer.invoke(IPC.stopAssistantReply, conversationId),
  runAssistantTaskNow: (taskId) => ipcRenderer.invoke(IPC.runAssistantTaskNow, taskId),
  onAssistantChanged: (callback) => {
    /** Passes on the conversation id only, not Electron's event. */
    const listener = (_event: unknown, conversationId: number) => callback(conversationId);
    ipcRenderer.on(IPC.assistantChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.assistantChanged, listener);
    };
  },
  getBotName: () => ipcRenderer.invoke(IPC.getBotName),
  getAssistantAttachment: (file) => ipcRenderer.invoke(IPC.getAssistantAttachment, file),
  openAssistantAttachment: (file) => ipcRenderer.invoke(IPC.openAssistantAttachment, file),
  setBotName: (name) => ipcRenderer.invoke(IPC.setBotName, name),
  onBotNameChanged: (callback) => {
    /** Passes on the name only, not Electron's event. */
    const listener = (_event: unknown, name: string) => callback(name);
    ipcRenderer.on(IPC.botNameChanged, listener);
    return () => {
      ipcRenderer.removeListener(IPC.botNameChanged, listener);
    };
  },
  getAudioDevices: () => ipcRenderer.invoke(IPC.getAudioDevices),
  startDictation: () => ipcRenderer.invoke(IPC.startDictation),
  openSystemSettings: (pane) => ipcRenderer.invoke(IPC.openSystemSettings, pane),
};

contextBridge.exposeInMainWorld("timeCenter", api);
