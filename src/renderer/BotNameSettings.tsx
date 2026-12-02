import { useEffect, useState, type FormEvent } from "react";
import { DEFAULT_BOT_NAME, MAX_BOT_NAME_CHARS } from "../shared/botName";
import { useBotName } from "./botName";
import { readableError } from "./CalendarSettings";

/** The assistant's name: what the first tab, the tray item, its replies and its Google Chat introduction call it. */
export function BotNameSettings() {
  const name = useBotName();
  const [typed, setTyped] = useState(name);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    setTyped(name);
  }, [name]);

  /**
   * Saves the name typed.
   * @param event The form's submit event.
   */
  const save = async (event: FormEvent) => {
    event.preventDefault();
    try {
      const saved = await window.timeCenter.setBotName(typed);
      setMessage(`Saved. It's called ${saved} now.`);
    } catch (error) {
      setMessage(readableError(error));
    }
  };

  return (
    <section className="bot-name-settings">
      <h1>Assistant</h1>
      <p className="lead">
        The name of the assistant on the first tab. It's used on the tab, in the menu bar menu, in notifications, and
        when it introduces itself in Google Chat.
      </p>
      <form className="settings" onSubmit={(event) => void save(event)}>
        <label>
          Name
          <input value={typed} maxLength={MAX_BOT_NAME_CHARS} placeholder={DEFAULT_BOT_NAME} onChange={(event) => setTyped(event.target.value)} />
        </label>
        <div className="actions">
          <button type="submit" disabled={typed.trim() === "" || typed.trim() === name}>
            Save
          </button>
          {name !== DEFAULT_BOT_NAME && (
            <button type="button" className="secondary" onClick={() => setTyped(DEFAULT_BOT_NAME)}>
              Back to {DEFAULT_BOT_NAME}
            </button>
          )}
        </div>
      </form>
      {message && <p className="message">{message}</p>}
    </section>
  );
}
