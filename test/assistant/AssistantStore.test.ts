import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssistantStore } from "../../src/main/assistant/AssistantStore";
import { Store } from "../../src/main/store/Store";
import type { TaskSchedule } from "../../src/shared/assistant";

const NOW = new Date(2026, 11, 1, 9).getTime();
const MIN = 60_000;
const DAILY: TaskSchedule = { kind: "daily", time: "17:00", weekday: null, date: null };

describe("AssistantStore", () => {
  let store: Store;
  let assistant: AssistantStore;

  beforeEach(() => {
    store = new Store(":memory:");
    assistant = new AssistantStore(store.db);
  });

  afterEach(() => {
    store.close();
  });

  it("should lengthen chat names cut short under the old limit from their first message", () => {
    const long = "Check PR 6500 comments and tell me which ones still need an answer from me before the release";
    const cut = assistant.createConversation(`${long.slice(0, 59)}…`, NOW);
    assistant.addMessage(cut, "user", [{ type: "text", text: long }], NOW);
    const short = assistant.createConversation("Short one", NOW);
    assistant.addMessage(short, "user", [{ type: "text", text: "Short one" }], NOW);
    const task = assistant.createConversation("End-of-day summ…", NOW, 7);
    assistant.addMessage(task, "user", [{ type: "text", text: "End-of-day summary of everything" }], NOW);
    const noMessage = assistant.createConversation("Lost words…", NOW);
    const picture = assistant.createConversation("photo-of-the-whiteboard-from-…", NOW);
    assistant.addMessage(picture, "user", [{ type: "attachment", name: "photo.png" }], NOW);

    expect(assistant.lengthenTitles((text) => text)).toBe(1);
    expect(assistant.getConversation(cut)?.title).toBe(long);
    expect(assistant.getConversation(short)?.title).toBe("Short one");
    expect(assistant.getConversation(task)?.title).toBe("End-of-day summ…");
    expect(assistant.getConversation(noMessage)?.title).toBe("Lost words…");
    expect(assistant.getConversation(picture)?.title).toBe("photo-of-the-whiteboard-from-…");
    expect(assistant.lengthenTitles((text) => text)).toBe(0);
  });

  it("should list pinned conversations first and always, however many others there are", () => {
    const old = assistant.createConversation("Old but pinned", NOW);
    const middle = assistant.createConversation("Middle", NOW + MIN);
    const newest = assistant.createConversation("Newest", NOW + 2 * MIN);
    assistant.setPinned(old, true);

    expect(assistant.listConversations(1).map((conversation) => conversation.id)).toEqual([old, newest]);
    expect(assistant.getConversation(old)?.pinned).toBe(true);
    expect(assistant.getConversation(middle)?.pinned).toBe(false);

    assistant.setPinned(old, false);
    expect(assistant.listConversations(10).map((conversation) => conversation.id)).toEqual([newest, middle, old]);
  });

  it("should list conversations most recently used first", () => {
    const first = assistant.createConversation("First", NOW);
    const second = assistant.createConversation("Second", NOW + MIN);
    assistant.addMessage(first, "user", [{ type: "text", text: "hi" }], NOW + 2 * MIN);

    expect(assistant.listConversations(10).map((conversation) => conversation.id)).toEqual([first, second]);
    expect(assistant.getConversation(first)?.updatedAt).toBe(NOW + 2 * MIN);
  });

  it("should keep a message's content blocks, steps and error", () => {
    const id = assistant.createConversation("Chat", NOW);
    const content = [{ type: "tool_use", id: "t1", name: "add_todo", input: { text: "Call Jane" } }];
    const steps = [{ label: "Added a TODO", undo: { kind: "delete-todo" as const, id: 4 }, undone: false }];
    const messageId = assistant.addMessage(id, "assistant", content, NOW, { steps, error: "Bedrock said: no", scheduled: true });

    expect(assistant.getMessage(messageId)).toEqual({
      id: messageId,
      conversationId: id,
      role: "assistant",
      content,
      at: NOW,
      steps,
      error: "Bedrock said: no",
      scheduled: true,
      nudge: null,
      reaction: null,
      hidden: false,
    });
  });

  it("should keep a nudge waiting until it's marked read, and never make an ordinary message a nudge", () => {
    const id = assistant.createConversation("Chat", NOW);
    const plain = assistant.addMessage(id, "user", [{ type: "text", text: "Hi" }], NOW);
    const nudge = assistant.addMessage(id, "user", [{ type: "text", text: "Also" }], NOW, { nudge: "waiting" });
    expect(assistant.getMessage(nudge)?.nudge).toBe("waiting");

    assistant.markNudgesRead([plain, nudge]);

    expect(assistant.getMessage(nudge)?.nudge).toBe("read");
    expect(assistant.getMessage(plain)?.nudge).toBeNull();
  });

  it("should set and clear a message's reaction, and keep a hidden note hidden", () => {
    const id = assistant.createConversation("Chat", NOW);
    const reply = assistant.addMessage(id, "assistant", [{ type: "text", text: "Done." }], NOW);
    const note = assistant.addMessage(id, "user", [{ type: "text", text: "[Ryan reacted 👍]" }], NOW, { hidden: true });
    expect(assistant.getMessage(reply)).toMatchObject({ reaction: null, hidden: false });

    assistant.setReaction(reply, "👍");
    expect(assistant.getMessage(reply)?.reaction).toBe("👍");
    assistant.setReaction(reply, null);

    expect(assistant.getMessage(reply)?.reaction).toBeNull();
    expect(assistant.getMessage(note)?.hidden).toBe(true);
  });

  it("should delete a conversation with its messages and approvals, and unhook its task", () => {
    const id = assistant.createConversation("Chat", NOW);
    const messageId = assistant.addMessage(id, "assistant", [], NOW);
    assistant.addApproval(id, messageId, { kind: "chat", title: "Send", text: "Hi", payload: {} });
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW + MIN, NOW);
    assistant.recordRun(taskId, NOW, NOW + MIN, id);

    assistant.deleteConversation(id);

    expect(assistant.getConversation(id)).toBeNull();
    expect(assistant.listMessages(id)).toEqual([]);
    expect(assistant.listApprovals(id)).toEqual([]);
    expect(assistant.getTask(taskId)?.conversationId).toBeNull();
  });

  it("should carry out an approval once even when Approve is pressed twice", () => {
    const id = assistant.createConversation("Chat", NOW);
    const approvalId = assistant.addApproval(id, 1, { kind: "chat", title: "Send", text: "Hi", payload: { to: "x" } });

    expect(assistant.claimApproval(approvalId)).toBe(true);
    expect(assistant.claimApproval(approvalId)).toBe(false);
    expect(assistant.getApproval(approvalId)?.state).toBe("sending");
    expect(assistant.settleApproval(approvalId, "done", "Sent", "https://chat", "Hi there")).toBe(true);
    expect(assistant.settleApproval(approvalId, "declined", null, null)).toBe(false);
    expect(assistant.getApproval(approvalId)).toMatchObject({ state: "done", result: "Sent", url: "https://chat", text: "Hi there" });
  });

  it("should fail a card the app closed while sending, so it can't be approved again", () => {
    const id = assistant.createConversation("Chat", NOW);
    const approvalId = assistant.addApproval(id, 1, { kind: "chat", title: "Send", text: "Hi", payload: {} });
    assistant.claimApproval(approvalId);

    assistant.failStuckApprovals();

    expect(assistant.getApproval(approvalId)?.state).toBe("failed");
    expect(assistant.claimApproval(approvalId)).toBe(false);
  });

  it("should report each settled approval to RyanBot once", () => {
    const id = assistant.createConversation("Chat", NOW);
    const waiting = assistant.addApproval(id, 1, { kind: "chat", title: "A", text: null, payload: {} });
    const settled = assistant.addApproval(id, 1, { kind: "chat", title: "B", text: null, payload: {} });
    assistant.settleApproval(settled, "declined", null, null);

    expect(assistant.unreportedApprovals(id).map((approval) => approval.id)).toEqual([settled]);
    assistant.markReported([settled]);
    expect(assistant.unreportedApprovals(id)).toEqual([]);
    expect(assistant.getApproval(waiting)?.state).toBe("waiting");
  });

  it("should list only unpaused tasks that are due", () => {
    const due = assistant.addTask({ title: "Due", prompt: "a", schedule: DAILY }, NOW - MIN, NOW);
    const later = assistant.addTask({ title: "Later", prompt: "b", schedule: DAILY }, NOW + MIN, NOW);
    const paused = assistant.addTask({ title: "Paused", prompt: "c", schedule: DAILY }, NOW - MIN, NOW);
    assistant.setPaused(paused, true, null);

    expect(assistant.dueTasks(NOW).map((task) => task.id)).toEqual([due]);
    expect(assistant.listTasks().map((task) => task.id)).toEqual([due, later, paused]);
  });

  it("should record a run and keep the task's conversation when the task is deleted", () => {
    const conversation = assistant.createConversation("Daily", NOW);
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const linked = assistant.createConversation("Daily", NOW, taskId);

    assistant.recordRun(taskId, NOW, NOW + 24 * 60 * MIN, conversation);
    expect(assistant.getTask(taskId)).toMatchObject({ lastRunAt: NOW, nextRunAt: NOW + 24 * 60 * MIN, conversationId: conversation });

    assistant.deleteTask(taskId);
    expect(assistant.getTask(taskId)).toBeNull();
    expect(assistant.getConversation(linked)?.taskId).toBeNull();
  });

  it("should start a chat in YOLO and keep it careful once it's switched off", () => {
    const id = assistant.createConversation("Chat", NOW);
    expect(assistant.getConversation(id)?.yolo).toBe(true);
    expect(assistant.yoloFor(id)).toBe(true);

    assistant.setYolo(id, false);
    expect(assistant.getConversation(id)?.yolo).toBe(false);
    expect(assistant.yoloFor(id)).toBe(false);
  });

  it("should start a task's own conversation with its switch off, so only the chat that set it up decides", () => {
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const runs = assistant.createConversation("Daily", NOW, taskId);
    expect(assistant.getConversation(runs)?.yolo).toBe(false);
    expect(assistant.yoloFor(runs)).toBe(false);
  });

  it("should run a task's conversation in YOLO only while the chat that set it up is", () => {
    const origin = assistant.createConversation("Where I asked", NOW);
    assistant.setYolo(origin, false);
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const runs = assistant.createConversation("Daily", NOW, taskId);
    assistant.setTaskOrigin(taskId, origin);

    expect(assistant.yoloFor(runs)).toBe(false);
    assistant.setYolo(origin, true);
    expect(assistant.yoloFor(runs)).toBe(true);
    // Switching YOLO on in the task's own conversation doesn't count: only the chat that set it up decides.
    assistant.setYolo(origin, false);
    assistant.setYolo(runs, true);
    expect(assistant.yoloFor(runs)).toBe(false);
  });

  it("should not hand a task to a new chat that reuses a deleted chat's id", () => {
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const runs = assistant.createConversation("Daily", NOW, taskId);
    const origin = assistant.createConversation("Where I asked", NOW);
    assistant.setTaskOrigin(taskId, origin);

    assistant.deleteConversation(origin);
    const reused = assistant.createConversation("Something else", NOW);
    assistant.setYolo(reused, true);

    expect(reused).toBe(origin);
    expect(assistant.yoloFor(runs)).toBe(false);
  });

  it("should keep a task careful once the chat that set it up is deleted", () => {
    const origin = assistant.createConversation("Where I asked", NOW);
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const runs = assistant.createConversation("Daily", NOW, taskId);
    assistant.setTaskOrigin(taskId, origin);
    assistant.setYolo(origin, true);

    assistant.deleteConversation(origin);
    expect(assistant.yoloFor(runs)).toBe(false);
    expect(assistant.yoloFor(9999)).toBe(false);
  });

  it("should let Haiku name a chat once, and never after it was renamed by hand", () => {
    const id = assistant.createConversation("how can I take a screenshot on a mac", NOW);
    expect(assistant.setHaikuTitle(id, "Mac screenshots")).toBe(true);
    expect(assistant.getConversation(id)?.title).toBe("Mac screenshots");
    expect(assistant.setHaikuTitle(id, "Second try")).toBe(false);

    const mine = assistant.createConversation("first line", NOW);
    assistant.renameConversation(mine, "My own name");
    expect(assistant.setHaikuTitle(mine, "Haiku name")).toBe(false);
    expect(assistant.getConversation(mine)?.title).toBe("My own name");
  });

  it("should list only chats still named after their first message, with that message's text", () => {
    const waiting = assistant.createConversation("Waiting", NOW);
    assistant.addMessage(waiting, "user", [{ type: "text", text: "What did I work on yesterday?" }], NOW);
    const named = assistant.createConversation("Named", NOW);
    assistant.addMessage(named, "user", [{ type: "text", text: "Hi" }], NOW);
    assistant.setHaikuTitle(named, "Greeting");
    const renamed = assistant.createConversation("Renamed", NOW);
    assistant.addMessage(renamed, "user", [{ type: "text", text: "Hi" }], NOW);
    assistant.renameConversation(renamed, "Mine");
    const filesOnly = assistant.createConversation("photo.png", NOW);
    assistant.addMessage(filesOnly, "user", [{ type: "attachment", file: "a.png", name: "photo.png", mediaType: "image/png", size: 1 } as never], NOW);
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const task = assistant.createConversation("Daily", NOW, taskId);
    assistant.addMessage(task, "user", [{ type: "text", text: "Sum up" }], NOW);

    expect(assistant.chatsToName()).toEqual([{ id: waiting, text: "What did I work on yesterday?" }]);
  });

  it("should stop offering a chat for naming once Haiku was tried, but still lengthen its first line", () => {
    const long = "word ".repeat(60).trim();
    const id = assistant.createConversation("Short…", NOW);
    assistant.addMessage(id, "user", [{ type: "text", text: long }], NOW);
    assistant.markNamingTried(id);
    expect(assistant.chatsToName()).toEqual([]);
    expect(assistant.setHaikuTitle(id, "Late name")).toBe(false);
    expect(assistant.lengthenTitles((text) => text)).toBe(1);
  });

  it("should not lengthen a name Haiku or Ryan gave", () => {
    const long = "word ".repeat(60).trim();
    const id = assistant.createConversation("Short…", NOW);
    assistant.addMessage(id, "user", [{ type: "text", text: long }], NOW);
    assistant.renameConversation(id, "Mine…");
    expect(assistant.lengthenTitles((text) => text)).toBe(0);
    expect(assistant.getConversation(id)?.title).toBe("Mine…");
  });

  it("should start every chat on Opus and keep the model picked for it", () => {
    const id = assistant.createConversation("Chat", NOW);
    expect(assistant.getConversation(id)?.model).toBe("opus");
    expect(assistant.modelFor(id)).toBe("opus");

    assistant.setModel(id, "haiku");
    expect(assistant.getConversation(id)?.model).toBe("haiku");
    expect(assistant.modelFor(id)).toBe("haiku");
    expect(assistant.listConversations(10)[0].model).toBe("haiku");
  });

  it("should run a task's conversation on the model of the chat that set it up, and on Opus once that chat is gone", () => {
    const origin = assistant.createConversation("Where I asked", NOW);
    const taskId = assistant.addTask({ title: "Daily", prompt: "Sum up", schedule: DAILY }, NOW, NOW);
    const runs = assistant.createConversation("Daily", NOW, taskId);
    assistant.setTaskOrigin(taskId, origin);

    assistant.setModel(origin, "sonnet");
    assistant.setModel(runs, "haiku");
    expect(assistant.modelFor(runs)).toBe("sonnet");

    assistant.deleteConversation(origin);
    expect(assistant.modelFor(runs)).toBe("opus");
    expect(assistant.modelFor(9999)).toBe("opus");
  });

  it("should read a model this version doesn't know as Opus", () => {
    const id = assistant.createConversation("Chat", NOW);
    store.db.prepare("UPDATE assistant_conversations SET model = 'gpt' WHERE id = ?").run(id);
    expect(assistant.getConversation(id)?.model).toBe("opus");
    expect(assistant.modelFor(id)).toBe("opus");
  });
});
