import { useEffect, useState } from "react";
import { MAX_REMIND_YEARS, REMIND_CHOICES, type RemindChoice, describeReminder, remindTime, toDateTimeInput } from "../shared/reminders";
import { readableError } from "./CalendarSettings";

/**
 * The popup behind an item's "Remind me later…" and the Reminders fold's "Change…": pick when, then "Remind me".
 * Nothing is sent anywhere; the item is hidden until then.
 * @param props.current The reminder already set, when changing one; the picker starts on it.
 * @param props.remind Saves the time.
 * @param props.onClose Closes the popup without changing anything.
 */
export function RemindDialog({ current, remind, onClose }: { current?: number | null; remind(at: number): Promise<void>; onClose(): void }) {
  const picker = useRemindChoice(current ?? null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    /** Esc closes the popup, unless it's saving or you're typing a time. */
    const onKey = (event: globalThis.KeyboardEvent) => {
      const typing = event.target instanceof HTMLInputElement && event.target.type === "datetime-local";
      if (event.key === "Escape" && !saving && !typing) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [saving, onClose]);

  /** Saves the reminder and closes the popup. */
  const save = async () => {
    if (picker.at === null || saving) {
      return;
    }
    setSaving(true);
    setProblem(null);
    try {
      await remind(picker.at);
      onClose();
    } catch (failure) {
      setProblem(readableError(failure));
      setSaving(false);
    }
  };

  return (
    <div className="dialog-backdrop">
      <div className="dialog chat-dialog" role="dialog" aria-modal="true" aria-labelledby="remind-dialog-title">
        <h2 id="remind-dialog-title">Remind me later</h2>
        <fieldset className="chat-purposes" disabled={saving}>
          <legend className="muted">When?</legend>
          <RemindPicker picker={picker} />
        </fieldset>
        {problem && <p className="error">{problem}</p>}
        <div className="dialog-actions">
          <button type="button" className="secondary" disabled={saving} onClick={onClose}>
            Cancel
          </button>
          <button type="button" disabled={picker.at === null || saving} onClick={() => void save()}>
            {saving ? "Saving…" : "Remind me"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** A reminder being picked: the choice, the typed time for "At a time I pick", and the time they come to. */
export interface RemindChoiceState {
  choice: RemindChoice;
  setChoice(choice: RemindChoice): void;
  custom: string;
  setCustom(custom: string): void;
  /** When it would go off, or null when the picked time can't be used. */
  at: number | null;
}

/**
 * Holds a reminder being picked. A new one starts on "In a day"; changing one starts on its current time.
 * @param current The reminder already set, or null.
 * @returns The state.
 */
export function useRemindChoice(current: number | null): RemindChoiceState {
  const [choice, setChoice] = useState<RemindChoice>(current === null ? "day" : "custom");
  const [custom, setCustom] = useState(() => toDateTimeInput(current ?? remindTime("day", Date.now()) ?? Date.now()));
  return { choice, setChoice, custom, setCustom, at: remindTime(choice, Date.now(), custom) };
}

/**
 * The reminder choices (in a day, a week, a month, or a time you pick), the date-time box for the last, and when
 * that comes to.
 * @param props.picker The reminder being picked.
 */
export function RemindPicker({ picker }: { picker: RemindChoiceState }) {
  return (
    <div className="chat-purpose-detail chat-remind">
      {REMIND_CHOICES.map((choice) => (
        <label key={choice.id}>
          <input type="radio" name="chat-remind" checked={picker.choice === choice.id} onChange={() => picker.setChoice(choice.id)} />
          {choice.label}
        </label>
      ))}
      {picker.choice === "custom" && (
        <input
          type="datetime-local"
          aria-label="Remind me at"
          value={picker.custom}
          min={toDateTimeInput(Date.now())}
          onChange={(event) => picker.setCustom(event.target.value)}
        />
      )}
      <span className="muted">
        {picker.at === null
          ? `Pick a time in the future, within ${MAX_REMIND_YEARS} years.`
          : `Nothing is sent. The item is hidden until ${describeReminder(picker.at)}, then comes back at the top with a notification.`}
      </span>
    </div>
  );
}
