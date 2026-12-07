import { useEffect, useState } from "react";
import { useBotName } from "./botName";
import { readableError } from "./CalendarSettings";

/** The commands the assistant may always run without asking, added from its Allow cards, each with Remove. */
export function AlwaysCommandsSettings() {
  const name = useBotName();
  const [rules, setRules] = useState<string[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    void window.timeCenter.listAlwaysCommands().then(setRules);
  }, []);

  /**
   * Stops always allowing one command.
   * @param rule e.g. "gh pr view".
   */
  const remove = async (rule: string) => {
    try {
      setRules(await window.timeCenter.removeAlwaysCommand(rule));
      setMessage(`${name} will ask again before running "${rule}".`);
    } catch (error) {
      setMessage(readableError(error));
    }
  };

  return (
    <section className="always-commands">
      <h1>Commands {name} may always run</h1>
      <p className="lead">
        Press <b>Always allow</b> on a command card and {name} stops asking before running that command, in every chat
        and in scheduled tasks, with any arguments. "gh pr view" covers <code>gh pr view 6500 --comments</code> but not{" "}
        <code>gh pr merge</code>.
      </p>
      {rules !== null && rules.length === 0 && <p className="muted">None yet.</p>}
      {rules !== null && rules.length > 0 && (
        <div className="settings">
          {rules.map((rule) => (
            <div className="ignored-app" key={rule}>
              <code>{rule}</code>
              <button type="button" className="secondary" onClick={() => void remove(rule)} aria-label={`Stop always allowing ${rule}`}>
                Remove
              </button>
            </div>
          ))}
        </div>
      )}
      {message && <p className="message">{message}</p>}
    </section>
  );
}
