import { useEffect, useState } from "react";
import { useBotName } from "./botName";
import {
  CHAT_PURPOSES,
  type ChatAsk,
  type ChatPurpose,
  type ChatTicket,
  MAX_CHAT_CHARS,
  MAX_CHAT_NOTE_CHARS,
  composeChatMessage,
} from "../shared/chatMessage";
import type { ChatDestination, ChatDraft } from "../shared/ipc";
import { readableError } from "./CalendarSettings";
import { RemindPicker, useRemindChoice } from "./RemindDialog";

/**
 * The popup that sends a Google Chat message about an item. First you say what it's for (delegate it, an update,
 * share its Jira ticket, or something else); then Opus picks who it goes to (shown at the top) and writes it. You can
 * change either, and the preview shows exactly what will be posted, robot and introduction included. Nothing is
 * sent until "Send". Or pick "Remind me later instead" (in a day, a week, a month, or at a time you pick): nothing
 * is sent, and the item is hidden until then.
 * @param props.listTickets Reads the Jira tickets "Share the Jira ticket" can offer.
 * @param props.prepare Has Opus pick and write for the purpose chosen.
 * @param props.find Looks people up by name or email, for "Someone else".
 * @param props.send Sends the message as edited to the place picked.
 * @param props.remind Hides the item until a time, then brings it back with a notification.
 * @param props.onClose Closes the popup without sending anything.
 */
export function ChatDialog({
  listTickets,
  prepare,
  find,
  send: sendMessage,
  remind,
  onClose,
}: {
  listTickets(): Promise<ChatTicket[]>;
  prepare(ask: ChatAsk): Promise<ChatDraft>;
  find(query: string): Promise<ChatDestination[]>;
  send(destinationId: string, body: string, shownFirstTime: boolean): Promise<void>;
  remind(at: number): Promise<void>;
  onClose(): void;
}) {
  const botName = useBotName();
  // "remind" is the choice to send nothing now and be reminded about the item later instead.
  const [purpose, setPurpose] = useState<ChatPurpose | "remind" | null>(null);
  const picker = useRemindChoice(null);
  const [tickets, setTickets] = useState<ChatTicket[] | null>(null);
  const [ticketKey, setTicketKey] = useState("");
  const [note, setNote] = useState("");
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState<ChatDraft | null>(null);
  const [places, setPlaces] = useState<ChatDestination[]>([]);
  const [placeId, setPlaceId] = useState("");
  const [body, setBody] = useState("");
  const [query, setQuery] = useState("");
  const [finding, setFinding] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    listTickets()
      .then((found) => {
        if (current) {
          setTickets(found);
          // Only the item's own ticket is chosen for you, so one click can't share an unrelated recent one.
          setTicketKey(found[0]?.onItem ? found[0].key : "");
        }
      })
      .catch(() => {
        if (current) {
          setTickets([]);
        }
      });
    return () => {
      current = false;
    };
    // Read once per popup: the caller passes a new function each render.
  }, []);

  useEffect(() => {
    /** Esc closes the popup, unless it's busy or you're typing in a field (so edits aren't lost). */
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      const isChoice = target instanceof HTMLInputElement && (target.type === "radio" || target.type === "checkbox");
      const inField = target instanceof HTMLElement && ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) && !isChoice;
      if (event.key === "Escape" && !sending && !writing && !inField) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sending, writing, onClose]);

  const remindAt = purpose === "remind" ? picker.at : null;
  const ask: ChatAsk | null =
    purpose === null || purpose === "remind"
      ? null
      : purpose === "ticket"
        ? ticketKey
          ? { purpose, ticketKey, note: "" }
          : null
        : purpose === "other"
          ? note.trim()
            ? { purpose, ticketKey: null, note }
            : null
          : { purpose, ticketKey: null, note: "" };
  const place = places.find((candidate) => candidate.id === placeId) ?? null;
  const ready = Boolean(draft) && place !== null && body.trim() !== "" && body.length <= MAX_CHAT_CHARS && !sending;

  /** Has Opus write the message for the purpose chosen. */
  const write = async () => {
    if (!ask || writing) {
      return;
    }
    setWriting(true);
    setProblem(null);
    try {
      const prepared = await prepare(ask);
      setDraft(prepared);
      setPlaces(prepared.destination ? [prepared.destination, ...prepared.alternatives] : prepared.alternatives);
      setPlaceId(prepared.destination?.id ?? "");
      setBody(prepared.body);
    } catch (failure) {
      setProblem(readableError(failure));
    } finally {
      setWriting(false);
    }
  };

  /** Hides the item until the reminder time and closes the popup; nothing is sent. */
  const remindLater = async () => {
    if (remindAt === null || sending) {
      return;
    }
    setSending(true);
    setProblem(null);
    try {
      await remind(remindAt);
      onClose();
    } catch (failure) {
      setProblem(readableError(failure));
      setSending(false);
    }
  };

  /** Goes back to choosing what the message is for, keeping the choices made. */
  const back = () => {
    setDraft(null);
    setProblem(null);
  };

  /** Looks up "Someone else" and picks the best match. */
  const lookUp = async () => {
    if (query.trim().length < 2 || finding) {
      return;
    }
    setFinding(true);
    setProblem(null);
    try {
      const found = await find(query.trim());
      if (found.length === 0) {
        setProblem(`Nobody called "${query.trim()}" is in your Chat spaces. Try their full email.`);
        return;
      }
      setPlaces((before) => [...found, ...before.filter((candidate) => !found.some((match) => match.id === candidate.id))]);
      setPlaceId(found[0].id);
      setQuery("");
    } catch (failure) {
      setProblem(readableError(failure));
    } finally {
      setFinding(false);
    }
  };

  /** Sends the message and closes the popup. */
  const send = async () => {
    if (!ready || !place) {
      return;
    }
    setSending(true);
    setProblem(null);
    try {
      await sendMessage(place.id, body, place.firstTime);
      onClose();
    } catch (failure) {
      setProblem(readableError(failure));
      setSending(false);
    }
  };

  return (
    <div className="dialog-backdrop">
      <div className="dialog chat-dialog" role="dialog" aria-modal="true" aria-labelledby="chat-dialog-title">
        <h2 id="chat-dialog-title">{purpose === "remind" ? "Remind me later" : "Send a Google Chat message"}</h2>
        {!draft && (
          <fieldset className="chat-purposes" disabled={writing}>
            <legend className="muted">What's it for?</legend>
            {CHAT_PURPOSES.map((choice) => (
              <div key={choice.id} className="chat-purpose">
                <label>
                  <input type="radio" name="chat-purpose" checked={purpose === choice.id} onChange={() => setPurpose(choice.id)} />
                  {choice.label}
                </label>
                {choice.id === "ticket" && purpose === "ticket" && (
                  <div className="chat-purpose-detail">
                    {tickets === null && <span className="muted">Finding your tickets…</span>}
                    {tickets !== null && tickets.length === 0 && (
                      <span className="muted">
                        No Jira ticket found on this item or created by you in the last 14 days (or Jira isn't connected in
                        Settings). Make one from this item's menu first, or pick Other.
                      </span>
                    )}
                    {tickets !== null && tickets.length > 0 && (
                      <select aria-label="Ticket" value={ticketKey} onChange={(event) => setTicketKey(event.target.value)}>
                        {ticketKey === "" && <option value="">Pick a ticket</option>}
                        {tickets.map((ticket) => (
                          <option key={ticket.key} value={ticket.key}>
                            {ticket.key} {ticket.summary === ticket.key ? "" : `· ${ticket.summary}`}
                            {ticket.onItem ? " (on this item)" : ""}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}
                {choice.id === "other" && purpose === "other" && (
                  <div className="chat-purpose-detail">
                    <textarea
                      aria-label="What should it say?"
                      placeholder="What should it say?"
                      rows={3}
                      maxLength={MAX_CHAT_NOTE_CHARS}
                      value={note}
                      onChange={(event) => setNote(event.target.value)}
                    />
                  </div>
                )}
              </div>
            ))}
            <div className="chat-purpose">
              <label>
                <input type="radio" name="chat-purpose" checked={purpose === "remind"} onChange={() => setPurpose("remind")} />
                Remind me later instead
              </label>
              {purpose === "remind" && <RemindPicker picker={picker} />}
            </div>
          </fieldset>
        )}
        {writing && <p className="muted">Opus is picking who it goes to and writing it…</p>}
        {draft && (
          <div className="jira-fields">
            <label className="wide">
              To
              <select value={placeId} disabled={sending} onChange={(event) => setPlaceId(event.target.value)}>
                {place === null && <option value="">Pick who it goes to</option>}
                {places.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.label}
                  </option>
                ))}
              </select>
            </label>
            {draft.why && placeId === draft.destination?.id && <p className="muted wide chat-why">{draft.why}</p>}
            <div className="wide chat-find">
              <input
                type="text"
                placeholder="Someone else: a name or email"
                value={query}
                disabled={sending || finding}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.preventDefault();
                    void lookUp();
                  }
                }}
              />
              <button type="button" className="secondary" disabled={sending || finding || query.trim().length < 2} onClick={() => void lookUp()}>
                {finding ? "Finding…" : "Find"}
              </button>
            </div>
            <label className="wide">
              Message
              <textarea value={body} rows={5} maxLength={MAX_CHAT_CHARS} disabled={sending} onChange={(event) => setBody(event.target.value)} />
            </label>
            {place && body.trim() !== "" && (
              <div className="wide chat-preview">
                <span className="muted">Will be posted as</span>
                <p>{composeChatMessage(body, place.firstTime, botName)}</p>
              </div>
            )}
          </div>
        )}
        {problem && <p className="error">{problem}</p>}
        <div className="dialog-actions">
          {draft && (
            <button type="button" className="link chat-back" disabled={sending} onClick={back}>
              ← Change what it's for
            </button>
          )}
          {/* Cancel works while Opus writes, so a slow draft can be abandoned; closing drops whatever comes back. */}
          <button type="button" className="secondary" disabled={sending} onClick={onClose}>
            Cancel
          </button>
          {draft ? (
            <button type="button" disabled={!ready} onClick={() => void send()}>
              {sending ? "Sending…" : "Send"}
            </button>
          ) : purpose === "remind" ? (
            <button type="button" disabled={remindAt === null || sending} onClick={() => void remindLater()}>
              {sending ? "Saving…" : "Remind me"}
            </button>
          ) : (
            <button type="button" disabled={!ask || writing} onClick={() => void write()}>
              {writing ? "Writing…" : "Write it"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
