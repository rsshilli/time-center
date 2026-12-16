import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  type AssistantApproval,
  type AssistantConversation,
  type AssistantStep,
  type AssistantTask,
  type AssistantThread,
  type AssistantTurn,
  type AssistantModel,
  ASSISTANT_MODEL_LABELS,
  ASSISTANT_MODELS,
  describeSchedule,
  MAX_ASSISTANT_MESSAGE_CHARS,
  MAX_TITLE_CHARS,
  REACTIONS,
} from "../shared/assistant";
import { parseInline, shortWhen, splitReply, upcomingWhen, type Inline } from "./assistantText";
import { APP_LINK, renderMarkdown } from "./markdown";
import { type CardField, type CardValue, cardFields } from "./cardDetails";
import { htmlToMarkdown } from "./pasteMarkdown";
import { useChatScroll } from "./chatScroll";
import { ATTACH_ACCEPT, MAX_ATTACHMENTS, type NewAttachment } from "../shared/attachments";
import { composeChatMessage } from "../shared/chatMessage";
import { DraftChips, type DraftFile, SentAttachments, forget, readDraftFiles } from "./attachmentUi";
import { useBotName } from "./botName";
import { readableError } from "./CalendarSettings";
import { FencedBlock } from "./CodeBlocks";
import { DictationButton } from "./DictationButton";
import { SideResizer } from "./SideResizer";
import { SIDE_WIDTH_KEY, readSideWidth } from "./sideWidth";

/** The address of a new, empty chat; a bare #/ryanbot opens the main chat instead. */
export const NEW_CHAT_HASH = "#/ryanbot/new";

/** The drag data type of a chat dragged in the side list, so only those can be dropped on Pinned or Chats. */
const CHAT_DRAG_TYPE = "application/x-ryanbot-chat";

/** Things to ask, offered on a new chat. */
const SUGGESTIONS = [
  "What did I work on yesterday?",
  "What's on my TODO list?",
  "How much time did I spend in meetings this week?",
  "Every weekday at 5 PM, sum up my day",
];

/**
 * The assistant's tab (RyanBot unless renamed in Settings): your conversations and scheduled tasks down the side,
 * the open conversation beside them, and a box to talk to it. Replies show as each step finishes; changes it made can be undone, and
 * anything other people would see waits on a card for your OK.
 * @param props.conversationId The open conversation, from the URL; null for a new chat.
 * @param props.onOpen Opens a conversation (or a new chat, with null).
 */
export function RyanBotScreen({ conversationId, onOpen }: { conversationId: number | null; onOpen: (id: number | null) => void }) {
  const [conversations, setConversations] = useState<AssistantConversation[]>([]);
  const [tasks, setTasks] = useState<AssistantTask[]>([]);
  const [thread, setThread] = useState<AssistantThread | null>(null);
  /** Whether the open conversation has been read at least once, so a chat still loading isn't shown as deleted. */
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Set while a suggestion is being sent, so a double click doesn't start two chats. */
  const [starting, setStarting] = useState(false);
  /** Whether files are being dragged over the chat, to show where to drop them. */
  const [dragging, setDragging] = useState(false);
  const [draggedChat, setDraggedChat] = useState<AssistantConversation | null>(null);
  /** Hands dropped files to the message box. */
  const dropInto = useRef<((files: File[]) => void) | null>(null);
  /** Set when you send a message, so the chat goes down to it; replies coming in never move it. */
  const justSent = useRef(false);
  const current = useRef(conversationId);
  current.current = conversationId;
  /** The chat list's width as you dragged it, or null for the automatic width that grows with the window. */
  const [sideWidth, setSideWidth] = useState<number | null>(() => readSideWidth(localStorage.getItem(SIDE_WIDTH_KEY)));
  const layout = useRef<HTMLDivElement>(null);
  const side = useRef<HTMLElement>(null);

  /**
   * Sets the chat list's width and remembers it for next time.
   * @param width The new width, or null to go back to automatic.
   */
  const resizeSide = (width: number | null) => {
    setSideWidth(width);
    if (width === null) {
      localStorage.removeItem(SIDE_WIDTH_KEY);
    } else {
      localStorage.setItem(SIDE_WIDTH_KEY, String(width));
    }
  };

  /** Reads the open conversation again. */
  const loadThread = useCallback(async () => {
    const id = current.current;
    if (id === null) {
      setThread(null);
      setLoaded(true);
      return;
    }
    const next = await window.timeCenter.getAssistantThread(id);
    if (current.current === id) {
      setThread(next);
      setLoaded(true);
    }
  }, []);

  /** Reads the conversation list and the scheduled tasks again. */
  const loadLists = useCallback(async () => {
    const [list, upcoming] = await Promise.all([window.timeCenter.listAssistantConversations(), window.timeCenter.listAssistantTasks()]);
    setConversations(list);
    setTasks(upcoming);
  }, []);

  useEffect(() => {
    void loadLists().catch((caught: unknown) => setError(readableError(caught)));
    return window.timeCenter.onAssistantChanged((changed) => {
      loadLists().catch((caught: unknown) => setError(readableError(caught)));
      if (changed === current.current) {
        loadThread().catch((caught: unknown) => setError(readableError(caught)));
      }
    });
  }, [loadLists, loadThread]);

  useEffect(() => {
    setError(null);
    setLoaded(false);
    setThread(null);
    void loadThread().catch((caught: unknown) => setError(readableError(caught)));
  }, [conversationId, loadThread]);

  // The tab on its own (the tab bar, the tray) opens the main chat; only "New chat" opens an empty one.
  useEffect(() => {
    if (conversationId === null && window.location.hash !== NEW_CHAT_HASH) {
      window.timeCenter
        .getMainAssistantChat()
        .then((id) => {
          // Replaced rather than added to the history, so Back from the main chat doesn't land here and bounce.
          if (current.current === null && window.location.hash !== NEW_CHAT_HASH) {
            window.location.replace(`#/ryanbot/${id}`);
          }
        })
        .catch((caught: unknown) => setError(readableError(caught)));
    }
  }, [conversationId]);

  // The open chat counts as read while you can see it: when it's opened or changes, and when the window comes back.
  useEffect(() => {
    /** Marks the open chat read, if the window is in front, and redraws the unread dots. */
    const markSeen = () => {
      const id = current.current;
      if (id === null || !thread || thread.conversation.id !== id || document.visibilityState !== "visible" || !document.hasFocus()) {
        return;
      }
      if (!thread.conversation.unread && !conversations.some((conversation) => conversation.id === id && conversation.unread)) {
        return;
      }
      window.timeCenter
        .markAssistantChatSeen(id)
        .then(loadLists)
        .catch((caught: unknown) => setError(readableError(caught)));
    };
    markSeen();
    window.addEventListener("focus", markSeen);
    return () => window.removeEventListener("focus", markSeen);
  }, [thread, conversations, loadLists]);

  /**
   * Turns a reply into a chat of its own and opens it.
   * @param messageId The reply's turn id.
   */
  const branch = async (messageId: number) => {
    if (conversationId === null) {
      return;
    }
    const id = await window.timeCenter.branchAssistantReply(conversationId, messageId);
    await loadLists();
    onOpen(id);
  };

  /**
   * Sends a message in the open conversation, or starts one.
   * @param text What you said.
   * @param files Files sent with it.
   */
  const send = async (text: string, files: NewAttachment[] = []) => {
    setError(null);
    justSent.current = true;
    const id = await window.timeCenter.sendAssistantMessage(conversationId, text, files).catch((caught: unknown) => {
      justSent.current = false;
      throw caught;
    });
    if (id !== conversationId) {
      onOpen(id);
    } else {
      await loadThread();
    }
  };

  /**
   * Runs a request and shows its error here.
   * @param action The request.
   */
  const attempt = (action: () => Promise<unknown>) => {
    setError(null);
    action().catch((caught: unknown) => setError(readableError(caught)));
  };

  /**
   * Pins a chat to the top of the list, or unpins it.
   * @param conversation The chat.
   * @param pinned Whether it stays at the top.
   */
  const pin = async (conversation: AssistantConversation, pinned: boolean) => {
    await window.timeCenter.setAssistantPinned(conversation.id, pinned);
    await loadLists();
  };

  /**
   * Pins or unpins the chat being dragged, when it was dropped on the other group.
   * @param pinned True when it was dropped on Pinned, false when dropped on Chats.
   */
  const dropChat = (pinned: boolean) => {
    const chat = draggedChat;
    setDraggedChat(null);
    if (chat !== null && chat.pinned !== pinned) {
      attempt(() => pin(chat, pinned));
    }
  };

  /**
   * Renames a chat; Haiku never renames it after this.
   * @param conversation The chat.
   * @param title The new name.
   */
  const rename = async (conversation: AssistantConversation, title: string) => {
    await window.timeCenter.renameAssistantConversation(conversation.id, title);
    await loadLists();
  };

  /**
   * Deletes a chat after you confirm, leaving it first when it is open.
   * @param conversation The chat.
   */
  const remove = async (conversation: AssistantConversation) => {
    if (!window.confirm(`Delete "${conversation.title}"? This can't be undone.`)) {
      return;
    }
    await window.timeCenter.deleteAssistantConversation(conversation.id);
    if (conversation.id === conversationId) {
      onOpen(await window.timeCenter.getMainAssistantChat());
    }
    await loadLists();
  };

  const main = conversations.find((conversation) => conversation.main) ?? null;
  const pinned = conversations.filter((conversation) => conversation.pinned && !conversation.main);
  const unpinned = conversations.filter((conversation) => !conversation.pinned && !conversation.main);
  const draggingPinned = draggedChat !== null && draggedChat.pinned;
  const draggingUnpinned = draggedChat !== null && !draggedChat.pinned;
  const missing = conversationId !== null && loaded && thread === null;
  return (
    <div
      className="ryanbot"
      ref={layout}
      style={sideWidth === null ? undefined : ({ "--ryanbot-side": `${sideWidth}px` } as CSSProperties)}
    >
      <aside className="ryanbot-side" ref={side}>
        {main && <MainChatButton conversation={main} open={main.id === conversationId} onOpen={() => onOpen(main.id)} />}
        <button type="button" className="ryanbot-new" onClick={() => onOpen(null)}>
          ＋ New chat
        </button>
        <Upcoming
          tasks={tasks}
          onOpen={onOpen}
          onPause={(task) => attempt(async () => setTasks(await window.timeCenter.setAssistantTaskPaused(task.id, !task.paused)))}
          onDelete={(task) => attempt(async () => setTasks(await window.timeCenter.deleteAssistantTask(task.id)))}
          onRunNow={(task) => attempt(async () => setTasks(await window.timeCenter.runAssistantTaskNow(task.id)))}
        />
        {(pinned.length > 0 || draggingUnpinned) && (
          <ChatDropZone accepting={draggingUnpinned} onDropChat={() => dropChat(true)}>
            <h2 className="ryanbot-side-heading">Pinned</h2>
            {pinned.length === 0 && <p className="ryanbot-drop-hint">Drop a chat here to pin it</p>}
            <ChatList
              conversations={pinned}
              openId={conversationId}
              onOpen={onOpen}
              onPin={(conversation) => attempt(() => pin(conversation, false))}
              onRename={(conversation, title) => attempt(() => rename(conversation, title))}
              onDelete={(conversation) => attempt(() => remove(conversation))}
              onDrag={setDraggedChat}
            />
          </ChatDropZone>
        )}
        <ChatDropZone accepting={draggingPinned} onDropChat={() => dropChat(false)}>
          <h2 className="ryanbot-side-heading">Chats</h2>
          {unpinned.length === 0 && (
            <p className="muted ryanbot-side-empty">
              {draggingPinned ? "Drop here to unpin it" : "Nothing yet."}
            </p>
          )}
          <ChatList
            conversations={unpinned}
            openId={conversationId}
            onOpen={onOpen}
            onPin={(conversation) => attempt(() => pin(conversation, true))}
            onRename={(conversation, title) => attempt(() => rename(conversation, title))}
            onDelete={(conversation) => attempt(() => remove(conversation))}
            onDrag={setDraggedChat}
          />
        </ChatDropZone>
      </aside>
      <SideResizer layout={layout} side={side} width={sideWidth} onChange={resizeSide} />
      <section
        className={dragging ? "ryanbot-main dragging" : "ryanbot-main"}
        onDragOver={(event: DragEvent) => {
          if (event.dataTransfer.types.includes("Files") && !missing) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(event: DragEvent) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
            setDragging(false);
          }
        }}
        onDrop={(event: DragEvent) => {
          event.preventDefault();
          setDragging(false);
          if (!missing) {
            dropInto.current?.([...event.dataTransfer.files]);
          }
        }}
      >
        {missing ? (
          <p className="muted ryanbot-gone">This chat has been deleted.</p>
        ) : conversationId === null ? (
          <Welcome
            onPick={(text) => {
              if (starting) {
                return;
              }
              setStarting(true);
              attempt(() => send(text).finally(() => setStarting(false)));
            }}
          />
        ) : thread === null ? (
          <div className="ryanbot-thread" />
        ) : (
          <Conversation
            key={`thread-${thread.conversation.id}`}
            thread={thread}
            justSent={justSent}
            onError={setError}
            onPick={(text) => attempt(() => send(text))}
            onBranch={(messageId) => attempt(() => branch(messageId))}
          />
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {/* A scheduled task's chat follows the chat that set it up, so its own switch would do nothing. */}
        {thread !== null && !missing && thread.conversation.taskId === null && (
          <div className="ryanbot-chat-settings">
            <ModelPicker
              model={thread.conversation.model}
              onChange={(model) => attempt(() => window.timeCenter.setAssistantModel(thread.conversation.id, model).then(loadLists))}
            />
            <YoloSwitch
              on={thread.conversation.yolo}
              onChange={(yolo) => attempt(() => window.timeCenter.setAssistantYolo(thread.conversation.id, yolo).then(loadLists))}
            />
            {thread.conversation.main && <CheckInButton busy={thread.busy} onError={setError} />}
          </div>
        )}
        <Composer
          key={conversationId ?? "new"}
          busy={(thread?.busy ?? false) || starting}
          canNudge={(thread?.busy ?? false) && !starting && conversationId !== null}
          disabled={missing}
          onSend={send}
          dropInto={dropInto}
          onStop={conversationId === null ? null : () => attempt(() => window.timeCenter.stopAssistantReply(conversationId))}
          onError={setError}
        />
      </section>
    </div>
  );
}

/**
 * The YOLO switch above the message box: on, RyanBot stops asking before each command or edit in this chat, and
 * asks only before something other people would see or anything touching passwords and keys.
 * @param props.on Whether YOLO is on.
 * @param props.onChange Switches it.
 */
function YoloSwitch({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={on ? "ryanbot-yolo on" : "ryanbot-yolo"}>
      <input type="checkbox" role="switch" checked={on} onChange={(event) => onChange(event.target.checked)} />
      <span className="ryanbot-yolo-track" aria-hidden="true" />
      <span className="ryanbot-yolo-label">
        <strong>YOLO</strong>{" "}
        {on
          ? "on: works like QbDCode — does everything without asking, except wiping folders, git commit or push, sudo, download-and-run, sending secrets off the Mac, and reading .env or key files."
          : "off: asks before each command or edit."}
      </span>
    </label>
  );
}

/**
 * The menu that picks which Claude model writes this chat's replies (the latest of each). New chats start on Opus.
 * @param props.model The chat's model.
 * @param props.onChange Called with the model picked.
 */
function ModelPicker({ model, onChange }: { model: AssistantModel; onChange: (model: AssistantModel) => void }) {
  return (
    <label className="ryanbot-model" title="Which Claude model answers in this chat. It applies from the next reply.">
      <span className="ryanbot-model-label">Model</span>
      <select value={model} onChange={(event) => onChange(event.target.value as AssistantModel)}>
        {ASSISTANT_MODELS.map((choice) => (
          <option key={choice} value={choice}>
            {ASSISTANT_MODEL_LABELS[choice]}
          </option>
        ))}
      </select>
    </label>
  );
}

/**
 * The main chat at the top of the side list, above everything else, with a dot when it has news you haven't seen.
 * @param props.conversation The main chat.
 * @param props.open Whether it's the chat showing.
 * @param props.onOpen Opens it.
 */
function MainChatButton({ conversation, open, onOpen }: { conversation: AssistantConversation; open: boolean; onOpen: () => void }) {
  const name = useBotName();
  return (
    <button
      type="button"
      className={open ? "ryanbot-main-chat active" : "ryanbot-main-chat"}
      onClick={onOpen}
      title={`Where ${name} posts your morning brief, check-ins and reminders`}
    >
      <span aria-hidden="true">🏠</span>
      <span className="ryanbot-main-chat-title">{conversation.title}</span>
      {conversation.unread && <span className="ryanbot-unread" role="img" aria-label="New" />}
    </button>
  );
}

/**
 * The main chat's "Check in now" button: RyanBot looks through email, Google Chat, side chats and TODOs straight
 * away instead of waiting for the next hour.
 * @param props.busy Whether RyanBot is already answering in the main chat.
 * @param props.onError Shows a problem.
 */
function CheckInButton({ busy, onError }: { busy: boolean; onError: (message: string | null) => void }) {
  const [running, setRunning] = useState(false);
  return (
    <button
      type="button"
      className="ryanbot-check-in"
      disabled={busy || running}
      title="Look through your email, Google Chat, side chats and TODOs now"
      onClick={() => {
        onError(null);
        setRunning(true);
        window.timeCenter
          .runAssistantCheckIn()
          .catch((caught: unknown) => onError(readableError(caught)))
          .finally(() => setRunning(false));
      }}
    >
      {running ? "Checking in…" : "Check in now"}
    </button>
  );
}

/**
 * The greeting and suggestions on a new chat.
 * @param props.onPick Sends a suggestion.
 */
function Welcome({ onPick }: { onPick: (text: string) => void }) {
  return (
    <div className="ryanbot-welcome">
      <div className="ryanbot-avatar big" aria-hidden="true">
        🐰
      </div>
      <h1>Hi Ryan. What can I do for you?</h1>
      <p className="muted">
        I can look at your time, calls, calendar, TODOs and Jira tickets, change your TODOs, and do things on a schedule. Anything other people
        would see waits for your OK.
      </p>
      <div className="ryanbot-suggestions">
        {SUGGESTIONS.map((text) => (
          <button type="button" key={text} className="ryanbot-suggestion" onClick={() => onPick(text)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The open conversation. It opens at the newest message and then stays where you scroll it: a reply coming in shows a
 * "New messages below" button instead of moving the page. Under the last reply, once it's finished, the next steps it
 * offers are buttons.
 * @param props.thread The conversation.
 * @param props.justSent Whether you've just sent a message, which the chat does scroll down to.
 * @param props.onError Shows a problem.
 * @param props.onPick Sends a next step as your message.
 * @param props.onBranch Turns a reply into a chat of its own.
 */
function Conversation({
  thread,
  justSent,
  onError,
  onPick,
  onBranch,
}: {
  thread: AssistantThread;
  justSent: RefObject<boolean>;
  onError: (message: string | null) => void;
  onPick: (text: string) => void;
  onBranch: (messageId: number) => void;
}) {
  const { box, newBelow, onScroll, toEnd } = useChatScroll(thread.turns, justSent);
  const last = thread.turns[thread.turns.length - 1];
  // A reaction being thought about shows the dots on their own, not inside the reply you reacted to.
  const waiting = thread.busy && (last?.role === "user" || thread.answeringReaction === true);
  const offered = !thread.busy && last?.role === "assistant" ? last.nextSteps : [];
  return (
    <div className="ryanbot-thread" ref={box} onScroll={onScroll}>
      {thread.conversation.main && thread.turns.length === 0 && !thread.busy && <MainChatIntro />}
      {thread.turns.map((turn, at) => (
        <Turn
          key={turn.id}
          conversationId={thread.conversation.id}
          turn={turn}
          working={thread.busy && !thread.answeringReaction && at === thread.turns.length - 1}
          busy={thread.busy}
          onError={onError}
          onBranch={() => onBranch(turn.id)}
        />
      ))}
      {offered.length > 0 && (
        <div className="ryanbot-next-steps" aria-label="Next steps">
          {offered.map((step) => (
            <button type="button" key={step} className="ryanbot-suggestion" onClick={() => onPick(step)}>
              {step}
            </button>
          ))}
        </div>
      )}
      {waiting && (
        <div className="ryanbot-turn assistant">
          <div className="ryanbot-avatar" aria-hidden="true">
            🐰
          </div>
          <div className="ryanbot-body">
            <Thinking />
          </div>
        </div>
      )}
      <div className="ryanbot-new-below" role="status">
        {newBelow && (
          <button type="button" onClick={toEnd}>
            ↓ New messages below
          </button>
        )}
      </div>
    </div>
  );
}

/** What the main chat says before anything has been posted in it. */
function MainChatIntro() {
  const name = useBotName();
  return (
    <div className="ryanbot-main-intro muted">
      <p>
        This is your main chat. On weekdays {name} posts a morning brief at 8:00, then checks in on the hour from 9 to 5 when something new needs
        you: email you haven't answered, Google Chat waiting on you, side chats with something for you. TODO reminders and scheduled tasks show up
        here too.
      </p>
      <p>Anything worth its own conversation can become one: press "Make this its own chat" under a reply.</p>
    </div>
  );
}

/**
 * One turn: your message on the right (with RyanBot's reaction to it), or RyanBot's reply with what it did, its
 * cards and the reactions you can leave on it.
 * @param props.conversationId The conversation.
 * @param props.turn The turn.
 * @param props.working Whether RyanBot is still writing it.
 * @param props.busy Whether RyanBot is still answering in this chat, so a nudge not read yet may still be.
 * @param props.onError Shows a problem.
 * @param props.onBranch Turns this reply into a chat of its own.
 */
function Turn({
  conversationId,
  turn,
  working,
  busy,
  onError,
  onBranch,
}: {
  conversationId: number;
  turn: AssistantTurn;
  working: boolean;
  busy: boolean;
  onError: (message: string | null) => void;
  onBranch: () => void;
}) {
  const name = useBotName();
  if (turn.role === "user") {
    return (
      <div className={`ryanbot-turn user${turn.nudge ? " nudge" : ""}`}>
        <div className="ryanbot-bubble">
          {turn.scheduled && <div className="ryanbot-scheduled">⏰ Scheduled task</div>}
          <SentAttachments attachments={turn.attachments} onError={onError} />
          {/* The same Markdown as RyanBot's replies, so a pasted list or bold label reads the way it was copied. */}
          {turn.text !== "" && <ReplyText text={turn.text} />}
          {turn.reaction ? (
            <span key={turn.reaction} className="ryanbot-reaction-badge" role="img" title={`${name} reacted ${turn.reaction}`} aria-label={`${name} reacted ${turn.reaction}`}>
              {turn.reaction}
            </span>
          ) : (
            // A message sent mid-reply gets a 👍 once RyanBot has read it, unless it picked an emoji of its own.
            turn.nudge === "read" && (
              <span key="read" className="ryanbot-reaction-badge" role="img" title={`${name} read this`} aria-label={`${name} read this`}>
                👍
              </span>
            )
          )}
        </div>
        {turn.nudge && <NudgeState state={turn.nudge} busy={busy} />}
      </div>
    );
  }
  return (
    <div className="ryanbot-turn assistant">
      <div className="ryanbot-avatar" aria-hidden="true">
        🐰
      </div>
      <div className="ryanbot-body">
        {/* In the order they happened, so each card sits after the words that asked for it and before what it let run. */}
        {turn.parts.map((part, at) =>
          part.kind === "text" ? (
            <ReplyText key={`text-${at}`} text={part.text} />
          ) : part.kind === "approval" ? (
            <ApprovalCard key={`card-${part.approval.id}`} approval={part.approval} onError={onError} />
          ) : (
            <StepList key={`steps-${at}`} steps={part.steps} onError={onError} />
          ),
        )}
        {working && <Thinking />}
        {turn.error && (
          <p className="error ryanbot-turn-error" role="alert">
            {turn.error}
          </p>
        )}
        {turn.text && !working && (
          <div className="ryanbot-reply-actions">
            <ReactionBar conversationId={conversationId} turn={turn} onError={onError} />
            <button type="button" className="ryanbot-branch" onClick={onBranch} title="Start a new chat with this reply, to make it a project of its own">
              ↗ Make this its own chat
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A run of steps RyanBot took, each with Undo when it changed your TODOs.
 * @param props.steps The steps.
 * @param props.onError Shows a problem.
 */
function StepList({ steps, onError }: { steps: AssistantStep[]; onError: (message: string | null) => void }) {
  return (
    <ul className="ryanbot-steps">
      {steps.map((step) => (
        <li key={`${step.messageId}-${step.index}`} className={step.undone ? "undone" : ""}>
          <span>
            {step.undone ? "↶" : "✓"} {step.label}
          </span>
          {step.undoable && !step.undone && (
            <button
              type="button"
              className="link"
              onClick={() => {
                onError(null);
                window.timeCenter.undoAssistantStep(step.messageId, step.index).catch((caught: unknown) => onError(readableError(caught)));
              }}
            >
              Undo
            </button>
          )}
          {step.undone && <span className="muted"> Undone</span>}
        </li>
      ))}
    </ul>
  );
}

/**
 * The emoji you can react to a reply with. The one you picked always shows; the rest appear when you hover the reply.
 * Clicking your current one takes it off.
 * @param props.conversationId The conversation.
 * @param props.turn The reply.
 * @param props.onError Shows a problem.
 */
function ReactionBar({ conversationId, turn, onError }: { conversationId: number; turn: AssistantTurn; onError: (message: string | null) => void }) {
  return (
    <div className={`ryanbot-reactions${turn.reaction ? " chosen" : ""}`} role="group" aria-label="React">
      {REACTIONS.map((emoji) => {
        const picked = turn.reaction === emoji;
        return (
          <button
            type="button"
            key={emoji}
            className={`ryanbot-reaction${picked ? " picked" : ""}`}
            aria-pressed={picked}
            title={picked ? "Take your reaction off" : `React ${emoji}`}
            aria-label={picked ? `Take your ${emoji} reaction off` : `React ${emoji}`}
            onClick={() => {
              onError(null);
              window.timeCenter.reactToAssistantMessage(conversationId, turn.id, picked ? null : emoji).catch((caught: unknown) => onError(readableError(caught)));
            }}
          >
            {emoji}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Under a message sent while RyanBot worked: whether it has read it yet.
 * @param props.state Waiting or read.
 * @param props.busy Whether RyanBot is still working, so a waiting nudge may still be read.
 */
function NudgeState({ state, busy }: { state: "waiting" | "read"; busy: boolean }) {
  const name = useBotName();
  if (state === "read") {
    // Shown as a 👍 on the bubble instead (Ryan, 2026-12-09: "a thumbs up would be better").
    return null;
  }
  if (busy) {
    return (
      <div className="ryanbot-nudge waiting" role="status">
        ⏳ Waiting for {name} to read this…
      </div>
    );
  }
  return <div className="ryanbot-nudge unread">Not read: {name} stopped first. Send it again if it still matters.</div>;
}

/** Three dots while the assistant works. */
function Thinking() {
  const name = useBotName();
  return (
    <div className="ryanbot-thinking" role="status" aria-label={`${name} is working`}>
      <span />
      <span />
      <span />
    </div>
  );
}

/**
 * RyanBot's words as full Markdown (headings, tables, lists, quotes, links, pictures), with code blocks and Mermaid
 * diagrams drawn by the chat itself.
 * @param props.text The reply.
 */
function ReplyText({ text }: { text: string }) {
  return (
    <div className="ryanbot-text">
      {splitReply(text).map((part, at) =>
        part.kind === "code" ? (
          <FencedBlock key={at} lang={part.lang} text={part.text} open={part.open} />
        ) : (
          <MarkdownPart key={at} text={part.text} />
        ),
      )}
    </div>
  );
}

/**
 * A stretch of Markdown, drawn as cleaned HTML, with a Copy button on each picture that puts the full-size picture
 * on the clipboard (right-click → Copy Image works too).
 * @param props.text The Markdown.
 */
function MarkdownPart({ text }: { text: string }) {
  const box = useRef<HTMLDivElement>(null);
  // renderMarkdown escapes raw HTML and runs DOMPurify, so this is the cleaned HTML, never the model's own.
  const html = useMemo(() => renderMarkdown(text), [text]);
  useEffect(() => {
    if (box.current) {
      addPictureCopyButtons(box.current);
    }
  }, [html]);
  return <div ref={box} className="ryanbot-markdown" onClick={followAppLink} dangerouslySetInnerHTML={{ __html: html }} />;
}

/**
 * Opens a link to another part of the app (`#/ryanbot/12`, `#/todos`) in this window instead of a browser: check-ins
 * and reminders link to side chats and the TODO tab that way.
 * @param event The click inside a reply.
 */
function followAppLink(event: MouseEvent<HTMLDivElement>): void {
  const link = (event.target as HTMLElement).closest("a");
  const href = link?.getAttribute("href") ?? "";
  if (APP_LINK.test(href)) {
    event.preventDefault();
    window.location.hash = href;
  }
}

/**
 * Wraps each picture in a box with a Copy button that shows on hover. Built with DOM calls rather than in the HTML,
 * so the cleaned Markdown never needs to allow buttons.
 * @param root The rendered Markdown.
 */
function addPictureCopyButtons(root: HTMLElement): void {
  for (const img of root.querySelectorAll("img")) {
    if (img.parentElement?.classList.contains("ryanbot-picture")) {
      continue;
    }
    const frame = document.createElement("span");
    frame.className = "ryanbot-picture";
    img.replaceWith(frame);
    frame.append(img);
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ryanbot-code-button ryanbot-picture-copy";
    button.textContent = "Copy";
    button.title = "Copy the picture at full size";
    button.addEventListener("click", () => {
      window.timeCenter
        .copyChatPicture(img.getAttribute("src") ?? "")
        .then(() => {
          button.textContent = "Copied";
        })
        .catch(() => {
          button.textContent = "Couldn't copy";
        })
        .finally(() => {
          window.setTimeout(() => {
            button.textContent = "Copy";
          }, 1500);
        });
    });
    frame.append(button);
  }
}

/**
 * Draws a line's runs.
 * @param runs The runs.
 * @returns The elements.
 */
function inline(runs: Inline[]): ReactNode[] {
  return runs.map((run, at) => {
    if (run.kind === "bold") {
      return <strong key={at}>{run.text}</strong>;
    }
    if (run.kind === "code") {
      return <code key={at}>{run.text}</code>;
    }
    if (run.kind === "link") {
      // Opens in your browser: the window hands every new-window link to the Mac.
      return (
        <a key={at} href={run.url} target="_blank" rel="noreferrer" title={run.url}>
          {run.text}
        </a>
      );
    }
    return <span key={at}>{run.text}</span>;
  });
}

/**
 * A card under RyanBot's reply: an Allow card for a step on the Mac, or an approval card for something others would see.
 * @param props.approval The card.
 * @param props.onError Shows a problem.
 */
function ApprovalCard({ approval, onError }: { approval: AssistantApproval; onError: (message: string | null) => void }) {
  const [open, setOpen] = useState(false);
  const bodyId = `ryanbot-card-${approval.id}`;
  const card = approval.kind === "permission" ? <PermissionCard approval={approval} onError={onError} /> : <ActionCard approval={approval} onError={onError} />;
  // Once answered (allowed, done or declined), a card folds to one line you can click to see it again. A failure stays open.
  if (approval.state !== "done" && approval.state !== "declined") {
    return card;
  }
  return (
    <div className="ryanbot-card-answered">
      <CardToggle approval={approval} open={open} controls={bodyId} onToggle={() => setOpen(!open)} />
      {open && <div id={bodyId}>{card}</div>}
    </div>
  );
}

/**
 * The one-line header of an answered card: whether it went ahead (or what it made, with its link) and what it was.
 * Clicking it shows or hides the whole card; it stays the same button either way, so keyboard focus stays on it.
 * @param props.approval The card.
 * @param props.open Whether the whole card is showing.
 * @param props.controls The id of the whole card's wrapper.
 * @param props.onToggle Shows or hides the whole card.
 */
function CardToggle({ approval, open, controls, onToggle }: { approval: AssistantApproval; open: boolean; controls: string; onToggle: () => void }) {
  const done = approval.state === "done";
  const outcome = approval.kind === "permission" ? (done ? "Allowed" : "Not allowed") : done ? (approval.result ?? "Done") : "Declined";
  return (
    <div className={`ryanbot-card-folded ${approval.state}`}>
      <button type="button" className="ryanbot-card-folded-toggle" onClick={onToggle} aria-expanded={open} aria-controls={controls} title={open ? "Fold the card" : "Show the whole card"}>
        <span className="ryanbot-card-folded-outcome">
          {done ? "✓" : "✕"} {outcome}
        </span>
        <span className="ryanbot-card-folded-title">{approval.title}</span>
        <span className="ryanbot-card-folded-chevron" aria-hidden="true">
          {open ? "▾" : "▸"}
        </span>
      </button>
      {done && approval.url && (
        <a href={approval.url} target="_blank" rel="noreferrer" className="ryanbot-card-folded-link">
          Open
        </a>
      )}
    </div>
  );
}

/**
 * Something RyanBot wants to do on the Mac or in your accounts (run a command, edit a file, send an email), waiting
 * for Allow: what it is, the exact command or change, and Allow, Don't allow, and where it's safe an "always" button:
 * for a connector tool (send an email) Always allow in this chat, for a command Always allow "gh pr view" for good.
 * File edits and clicks never offer it: each is different.
 * @param props.approval The card.
 * @param props.onError Shows a problem.
 */
function PermissionCard({ approval, onError }: { approval: AssistantApproval; onError: (message: string | null) => void }) {
  const waiting = approval.state === "waiting";
  /** Sends your answer. */
  const answer = (allow: boolean, always = false) => {
    onError(null);
    const sent = allow ? window.timeCenter.approveAssistantCard(approval.id, null, always) : window.timeCenter.declineAssistantCard(approval.id);
    sent.catch((caught: unknown) => onError(readableError(caught)));
  };
  return (
    <div className={`ryanbot-card permission ${approval.state}`}>
      <div className="ryanbot-card-title">
        {waiting ? "Allow? " : ""}
        {approval.title}
      </div>
      {approval.text !== null && approval.text !== "" && <PermissionDetails text={approval.text} />}
      {waiting && (
        <div className="ryanbot-card-actions">
          <button type="button" onClick={() => answer(true)}>
            Allow
          </button>
          {approval.canAlways && approval.alwaysRules !== null && (
            <button
              type="button"
              className="secondary"
              onClick={() => answer(true, true)}
              title={`Never ask again before running ${approval.alwaysRules.join(" or ")} commands, in any chat. Remove it in Settings.`}
            >
              Always allow {approval.alwaysRules.join(", ")}
            </button>
          )}
          {approval.canAlways && approval.alwaysRules === null && (
            <button type="button" className="secondary" onClick={() => answer(true, true)} title="Don't ask again for this tool in this chat until Time Center restarts">
              Always allow in this chat
            </button>
          )}
          <button type="button" className="secondary" onClick={() => answer(false)}>
            Don't allow
          </button>
        </div>
      )}
      {approval.state === "done" && <div className="ryanbot-card-result ok">✓ {approval.result ?? "Allowed."}</div>}
      {approval.state === "declined" && <div className="muted">Not allowed. Nothing was done.</div>}
      {approval.state === "failed" && <div className="muted">{approval.result}</div>}
    </div>
  );
}

/**
 * What an Allow card asks to do. A tool's settings read as a form (Title, When, Guests…), with the exact text it
 * gets one click away; a command, file or diff stays as code.
 * @param props.text The card's text.
 */
function PermissionDetails({ text }: { text: string }) {
  const [raw, setRaw] = useState(false);
  const fields = useMemo(() => cardFields(text), [text]);
  if (fields === null) {
    return <pre className="ryanbot-card-code">{text}</pre>;
  }
  return (
    <div className="ryanbot-card-details">
      {raw ? <pre className="ryanbot-card-code">{text}</pre> : <FieldList fields={fields} />}
      <button type="button" className="link ryanbot-card-raw" onClick={() => setRaw(!raw)} aria-pressed={raw}>
        {raw ? "Hide details" : "Show details"}
      </button>
    </div>
  );
}

/**
 * Labelled rows, label on the left and its value on the right.
 * @param props.fields The rows.
 */
function FieldList({ fields }: { fields: CardField[] }) {
  return (
    <dl className="ryanbot-fields">
      {fields.map((field, index) => (
        <div className="ryanbot-field" key={`${field.label}-${index}`}>
          <dt>{field.label}</dt>
          <dd>
            <FieldValue value={field.value} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * One value: words with working links, a row of names, or a group of rows inside it.
 * @param props.value The value.
 */
function FieldValue({ value }: { value: CardValue }) {
  if (value.kind === "chips") {
    return (
      <span className="ryanbot-chips">
        {value.items.map((item, index) => (
          <span className="ryanbot-chip" key={`${item}-${index}`}>
            {item}
          </span>
        ))}
      </span>
    );
  }
  if (value.kind === "fields") {
    return <FieldList fields={value.fields} />;
  }
  return (
    <>
      {value.text.split("\n").map((line, index) => (
        <span key={index}>
          {index > 0 && <br />}
          {inline(parseInline(line))}
        </span>
      ))}
    </>
  );
}

/**
 * A Chat message, Jira move or Jira draft RyanBot wants to make: what it is, the message (editable), and Approve or
 * Decline; afterwards, how it went.
 * @param props.approval The card.
 * @param props.onError Shows a problem.
 */
function ActionCard({ approval, onError }: { approval: AssistantApproval; onError: (message: string | null) => void }) {
  const name = useBotName();
  const [text, setText] = useState(approval.text ?? "");
  const waiting = approval.state === "waiting";
  return (
    <div className={`ryanbot-card ${approval.state}`}>
      <div className="ryanbot-card-title">
        {waiting ? "Needs your OK: " : ""}
        {approval.title}
      </div>
      {approval.text !== null &&
        (waiting ? (
          <>
            <textarea className="ryanbot-card-text" value={text} rows={Math.min(8, Math.max(2, text.split("\n").length + 1))} onChange={(event) => setText(event.target.value)} />
            {approval.kind === "chat" && text.trim() !== "" && (
              <div className="chat-preview">
                <span className="muted">Will be posted as</span>
                <p>{composeChatMessage(text, approval.firstTime, name)}</p>
              </div>
            )}
          </>
        ) : (
          <div className="ryanbot-card-sent">{approval.text}</div>
        ))}
      {waiting && (
        <div className="ryanbot-card-actions">
          <button
            type="button"
            disabled={approval.text !== null && text.trim() === ""}
            onClick={() => {
              onError(null);
              window.timeCenter.approveAssistantCard(approval.id, approval.text === null ? null : text).catch((caught: unknown) => onError(readableError(caught)));
            }}
          >
            Approve
          </button>
          <button
            type="button"
            className="secondary"
            onClick={() => {
              onError(null);
              window.timeCenter.declineAssistantCard(approval.id).catch((caught: unknown) => onError(readableError(caught)));
            }}
          >
            Decline
          </button>
        </div>
      )}
      {approval.state === "sending" && <div className="muted">Working on it…</div>}
      {approval.state === "done" && (
        <div className="ryanbot-card-result ok">
          ✓ {approval.result ?? "Done."}{" "}
          {approval.url && (
            <a href={approval.url} target="_blank" rel="noreferrer">
              Open
            </a>
          )}
        </div>
      )}
      {approval.state === "declined" && <div className="muted">Declined. Nothing was done.</div>}
      {approval.state === "failed" && <div className="error">Didn't work: {approval.result}</div>}
    </div>
  );
}

/**
 * RyanBot's scheduled tasks, with their next run, Pause and Delete.
 * @param props.tasks The tasks.
 * @param props.onOpen Opens a task's conversation.
 * @param props.onPause Pauses or resumes one.
 * @param props.onDelete Deletes one.
 * @param props.onRunNow Runs one straight away.
 */
function Upcoming({
  tasks,
  onOpen,
  onPause,
  onDelete,
  onRunNow,
}: {
  tasks: AssistantTask[];
  onOpen: (id: number) => void;
  onPause: (task: AssistantTask) => void;
  onDelete: (task: AssistantTask) => void;
  onRunNow: (task: AssistantTask) => void;
}) {
  const name = useBotName();
  return (
    <>
      <h2 className="ryanbot-side-heading">Upcoming</h2>
      {tasks.length === 0 && <p className="muted ryanbot-side-empty">Ask {name} to do something on a schedule, like "every Friday at 4, list my open tickets".</p>}
      <ul className="ryanbot-tasks">
        {tasks.map((task) => (
          <li key={task.id} className={task.paused ? "paused" : ""}>
            <button
              type="button"
              className="ryanbot-task"
              disabled={task.conversationId === null}
              title={task.conversationId === null ? task.prompt : `${task.prompt}\n\nOpen its answers`}
              onClick={() => task.conversationId !== null && onOpen(task.conversationId)}
            >
              <span className="ryanbot-task-title">{task.title}</span>
              <span className="ryanbot-task-when">
                {describeSchedule(task.schedule)}
                {task.paused ? " · paused" : task.nextRunAt === null ? " · finished" : ` · next ${upcomingWhen(task.nextRunAt, Date.now())}`}
              </span>
            </button>
            <span className="ryanbot-task-actions">
              <button type="button" className="link" onClick={() => onRunNow(task)}>
                Run now
              </button>
              {task.nextRunAt !== null || task.paused ? (
                <button type="button" className="link" onClick={() => onPause(task)}>
                  {task.paused ? "Resume" : "Pause"}
                </button>
              ) : null}
              <button type="button" className="link" onClick={() => onDelete(task)}>
                Delete
              </button>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}

/**
 * One group of chats in the side list, each with rename, pin and delete buttons that show on hover (a pinned chat's
 * pin always shows). Double-clicking a chat's name renames it too.
 * @param props.conversations The chats in this group.
 * @param props.openId The open chat, to highlight.
 * @param props.onOpen Opens a chat.
 * @param props.onPin Pins or unpins a chat (the group decides which).
 * @param props.onRename Renames a chat.
 * @param props.onDelete Deletes a chat.
 * @param props.onDrag Told which chat is being dragged, and null when the drag ends.
 */
function ChatList({
  conversations,
  openId,
  onOpen,
  onPin,
  onRename,
  onDelete,
  onDrag,
}: {
  conversations: AssistantConversation[];
  openId: number | null;
  onOpen: (id: number) => void;
  onPin: (conversation: AssistantConversation) => void;
  onRename: (conversation: AssistantConversation, title: string) => void;
  onDelete: (conversation: AssistantConversation) => void;
  onDrag: (conversation: AssistantConversation | null) => void;
}) {
  const [editingId, setEditingId] = useState<number | null>(null);
  return (
    <ul className="ryanbot-chats">
      {conversations.map((conversation) => {
        if (conversation.id === editingId) {
          return (
            <li key={conversation.id} className={conversation.id === openId ? "active" : ""}>
              <ChatNameEditor
                title={conversation.title}
                onDone={(title) => {
                  setEditingId(null);
                  if (title !== null) {
                    onRename(conversation, title);
                  }
                }}
              />
            </li>
          );
        }
        return (
          <li
            key={conversation.id}
            className={conversation.id === openId ? "active" : ""}
            draggable
            onDragStart={(event: DragEvent) => {
              event.dataTransfer.setData(CHAT_DRAG_TYPE, String(conversation.id));
              event.dataTransfer.effectAllowed = "move";
              // Shown a tick later: Chrome is known to cancel a drag whose page changes during dragstart (a
              // precaution; Playwright's simulated drag works either way, so not seen here).
              window.setTimeout(() => onDrag(conversation), 0);
            }}
            onDragEnd={() => onDrag(null)}
          >
            <button
              type="button"
              className="ryanbot-chat"
              onClick={() => onOpen(conversation.id)}
              onDoubleClick={() => setEditingId(conversation.id)}
              title={`${conversation.title}\nDouble-click to rename`}
            >
              <span className="ryanbot-chat-title">
                {conversation.taskId !== null && <span aria-label="Scheduled task">⏰ </span>}
                {conversation.yolo && <span aria-label="YOLO on">⚡ </span>}
                {conversation.title}
              </span>
              {conversation.unread && <span className="ryanbot-unread" role="img" aria-label="New reply" />}
              <span className="ryanbot-chat-when">{shortWhen(conversation.updatedAt, Date.now())}</span>
            </button>
            <span className="ryanbot-chat-actions">
              <button
                type="button"
                className="ryanbot-chat-rename"
                aria-label={`Rename "${conversation.title}"`}
                title="Rename this chat"
                onClick={() => setEditingId(conversation.id)}
              >
                ✎
              </button>
              <button
                type="button"
                className={conversation.pinned ? "ryanbot-chat-pin pinned" : "ryanbot-chat-pin"}
                aria-label={conversation.pinned ? `Unpin "${conversation.title}"` : `Pin "${conversation.title}"`}
                aria-pressed={conversation.pinned}
                title={conversation.pinned ? "Unpin this chat" : "Pin this chat to the top"}
                onClick={() => onPin(conversation)}
              >
                📌
              </button>
              <button
                type="button"
                className="ryanbot-chat-delete"
                aria-label={`Delete "${conversation.title}"`}
                title="Delete this chat"
                onClick={() => onDelete(conversation)}
              >
                ×
              </button>
            </span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A group of the side list that a dragged chat can be dropped on, outlined while a drop would move the chat there.
 * Only chats dragged from this list count, so dropping files or text here does nothing.
 * @param props.accepting Whether the chat being dragged would move here (it's in the other group).
 * @param props.onDropChat Called when that chat is dropped here.
 * @param props.children The group's heading and list.
 */
function ChatDropZone({ accepting, onDropChat, children }: { accepting: boolean; onDropChat: () => void; children: ReactNode }) {
  // Enters minus leaves: each child the pointer crosses sends its own pair, and Chrome doesn't always say where a
  // leave went, so counting is steadier than checking relatedTarget.
  const [depth, setDepth] = useState(0);
  useEffect(() => {
    if (!accepting) {
      setDepth(0);
    }
  }, [accepting]);
  const className = ["ryanbot-drop-zone", accepting ? "accepting" : "", accepting && depth > 0 ? "over" : ""].filter(Boolean).join(" ");
  return (
    <div
      className={className}
      onDragEnter={() => setDepth((count) => count + 1)}
      onDragLeave={() => setDepth((count) => Math.max(0, count - 1))}
      onDragOver={(event: DragEvent) => {
        if (accepting && event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) {
          event.preventDefault();
          event.dataTransfer.dropEffect = "move";
        }
      }}
      onDrop={(event: DragEvent) => {
        setDepth(0);
        if (accepting && event.dataTransfer.types.includes(CHAT_DRAG_TYPE)) {
          event.preventDefault();
          onDropChat();
        }
      }}
    >
      {children}
    </div>
  );
}

/**
 * The box a chat's name turns into while you rename it: Enter or clicking away saves, Esc cancels.
 * @param props.title The current name.
 * @param props.onDone Called with the new name, or null when cancelled or left unchanged or empty.
 */
function ChatNameEditor({ title, onDone }: { title: string; onDone: (title: string | null) => void }) {
  const [value, setValue] = useState(title);
  const finished = useRef(false);
  /** Ends editing once, with the typed name when it changed. */
  const finish = (save: boolean) => {
    if (finished.current) {
      return;
    }
    finished.current = true;
    const name = value.trim().replace(/\s+/g, " ");
    onDone(save && name !== "" && name !== title ? name : null);
  };
  return (
    <input
      className="ryanbot-chat-rename-box"
      aria-label="Chat name"
      value={value}
      maxLength={MAX_TITLE_CHARS}
      autoFocus
      onFocus={(event) => event.target.select()}
      onChange={(event) => setValue(event.target.value)}
      onBlur={() => finish(true)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault();
          finish(true);
        } else if (event.key === "Escape") {
          event.preventDefault();
          finish(false);
        }
      }}
    />
  );
}

/**
 * The message box: Enter sends, Shift+Enter starts a new line, and the mic types what you say. Pictures and files
 * come in by pasting, dropping them on the chat, or the 📎 button, and wait above the box until sent.
 * While RyanBot answers, what you send is a nudge: it reads it between steps.
 * @param props.busy Whether RyanBot is still answering here.
 * @param props.canNudge Whether a message sent now would reach the reply being written (false while a new chat starts).
 * @param props.disabled Whether the box is off (the chat was deleted).
 * @param props.onSend Sends a message with its files.
 * @param props.dropInto Set here, so files dropped anywhere on the chat land in this box.
 * @param props.onStop Stops the reply being written, or null when there's no chat yet.
 * @param props.onError Shows a problem.
 */
function Composer({
  busy,
  canNudge,
  disabled,
  onSend,
  dropInto,
  onStop,
  onError,
}: {
  busy: boolean;
  canNudge: boolean;
  disabled: boolean;
  onSend: (text: string, files: NewAttachment[]) => Promise<void>;
  dropInto: { current: ((files: File[]) => void) | null };
  onStop: (() => void) | null;
  onError: (message: string | null) => void;
}) {
  const name = useBotName();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const [files, setFiles] = useState<DraftFile[]>([]);
  /** The files in the box right now, ahead of the next render, so two quick pastes count each other. */
  const current = useRef<DraftFile[]>([]);
  const box = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const blocked = (busy && !canNudge) || sending || disabled;
  const empty = text.trim() === "" && files.length === 0;

  /**
   * Adds files to the box, saying which couldn't be added.
   * @param incoming The files.
   */
  const addFiles = async (incoming: File[]) => {
    if (incoming.length === 0) {
      return;
    }
    const { drafts, problems } = await readDraftFiles(incoming, current.current.length);
    const room = Math.max(0, MAX_ATTACHMENTS - current.current.length);
    const extra = drafts.slice(room);
    if (extra.length > 0) {
      forget(extra);
      problems.push(`Attach up to ${MAX_ATTACHMENTS} files to one message.`);
    }
    keep([...current.current, ...drafts.slice(0, room)]);
    onError(problems.length > 0 ? [...new Set(problems)].join(" ") : null);
    box.current?.focus();
  };
  dropInto.current = (dropped) => void addFiles(dropped);

  /**
   * Sets the files in the box.
   * @param next The files.
   */
  const keep = (next: DraftFile[]) => {
    current.current = next;
    setFiles(next);
  };

  /**
   * Takes a file out of the box.
   * @param key The draft.
   */
  const removeFile = (key: string) => {
    forget(current.current.filter((file) => file.key === key));
    keep(current.current.filter((file) => file.key !== key));
  };

  useEffect(() => () => forget(current.current), []);

  /**
   * Takes pictures and files from a paste. Text copied from Claude Desktop or a web page keeps its headings, bold,
   * lists and links as Markdown; anything else pastes as usual.
   * @param event The paste.
   */
  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = [...event.clipboardData.files];
    if (pasted.length > 0) {
      event.preventDefault();
      void addFiles(pasted);
      return;
    }
    const markdown = htmlToMarkdown(event.clipboardData.getData("text/html"));
    if (markdown === null) {
      return;
    }
    event.preventDefault();
    // insertText keeps ⌘Z working and fires the box's onChange, as a typed paste would.
    if (!document.execCommand("insertText", false, markdown)) {
      const target = event.currentTarget;
      setText(`${target.value.slice(0, target.selectionStart)}${markdown}${target.value.slice(target.selectionEnd)}`);
    }
  };

  useEffect(() => {
    if (!blocked && !typingElsewhere(box.current)) {
      box.current?.focus();
    }
  }, [blocked]);

  /** Sends what's typed and the files, keeping both in the box if sending fails. */
  const submit = async () => {
    const message = text.trim();
    if (empty || blocked) {
      return;
    }
    setSending(true);
    const sent = current.current;
    try {
      await onSend(
        message,
        sent.map(({ name, mediaType, data }) => ({ name, mediaType, data })),
      );
      setText("");
      forget(sent);
      keep(current.current.filter((file) => !sent.includes(file)));
    } catch (caught) {
      onError(readableError(caught));
    } finally {
      setSending(false);
    }
  };

  /** Enter sends; Shift+Enter (or typing in an IME) doesn't. */
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void submit();
    }
  };

  return (
    <div className="ryanbot-composer">
      <DraftChips files={files} onRemove={removeFile} />
      <button
        type="button"
        className="ryanbot-attach"
        disabled={disabled}
        onClick={() => picker.current?.click()}
        aria-label="Attach pictures or files"
        title="Attach pictures or files (or paste, or drop them here)"
      >
        📎
      </button>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        accept={ATTACH_ACCEPT}
        onChange={(event) => {
          void addFiles([...(event.target.files ?? [])]);
          event.target.value = "";
        }}
      />
      <textarea
        ref={box}
        value={text}
        maxLength={MAX_ASSISTANT_MESSAGE_CHARS}
        rows={Math.min(8, Math.max(1, text.split("\n").length))}
        placeholder={
          canNudge
            ? `${name} is working… type to nudge (read between steps)`
            : busy
              ? `${name} is answering…`
              : `Ask ${name} to do something, or ask about your time, calls and TODOs`
        }
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={onKeyDown}
        onPaste={onPaste}
        aria-label={`Message ${name}`}
      />
      <DictationButton disabled={disabled} onError={onError} target={box} />
      {busy && onStop && (empty || !canNudge) ? (
        <button type="button" className="ryanbot-send" onClick={onStop} aria-label="Stop" title={`Stop ${name}`}>
          ■
        </button>
      ) : (
        <button
          type="button"
          className="ryanbot-send"
          disabled={blocked || empty}
          onClick={() => void submit()}
          aria-label={canNudge ? "Send nudge" : "Send"}
          title={canNudge ? `Send to ${name} while it works` : undefined}
        >
          ↑
        </button>
      )}
    </div>
  );
}

/**
 * Whether Ryan is typing in some other box, such as a chat's name. Opening a chat by double-clicking it to rename
 * would otherwise move the cursor to the message box and close the name box straight away.
 * @param composer The message box.
 * @returns True when another text box or editable element has the cursor.
 */
function typingElsewhere(composer: HTMLElement | null): boolean {
  const active = document.activeElement;
  if (active === null || active === composer) {
    return false;
  }
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement || (active as HTMLElement).isContentEditable;
}
