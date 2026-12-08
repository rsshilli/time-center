import type { RefObject } from "react";
import { readableError } from "./CalendarSettings";

/**
 * The mic button, which works like QbDCode's: it puts the cursor at the end of the text box and starts Mac
 * Dictation, so the words appear in the box as you speak. macOS shows its own listening mark by the cursor; Esc or
 * clicking elsewhere stops it. It listens on the Mac's default microphone (Settings → Audio shows which).
 * @param props.target The text box the words go into.
 * @param props.onError Called with a problem to show, or null to clear one.
 * @param props.disabled Whether the button can be used.
 */
export function DictationButton({
  target,
  onError,
  disabled,
}: {
  target: RefObject<HTMLTextAreaElement | null>;
  onError: (message: string | null) => void;
  disabled: boolean;
}) {
  /** Focuses the box, with the cursor after what is already there, and asks macOS to start listening. */
  const start = async () => {
    const box = target.current;
    if (!box) {
      return;
    }
    onError(null);
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    try {
      await window.timeCenter.startDictation();
    } catch (caught) {
      onError(`Couldn't start Dictation: ${readableError(caught)}`);
    }
  };

  return (
    <button
      type="button"
      className="mic-button"
      aria-label="Dictate"
      title="Dictate: talk and the words appear as you speak. Press Esc to stop. Nothing happens? Turn on Dictation in System Settings → Keyboard."
      disabled={disabled}
      // Keep focus in the text box: a click would otherwise move it to the button before Dictation starts.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void start()}
    >
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"
        />
      </svg>
    </button>
  );
}
