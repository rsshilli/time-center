import { useState } from "react";
import type { NewTodo } from "../shared/ipc";
import { readableError } from "./CalendarSettings";

/** The longest project name shown on the button; the full name is in its tooltip. */
const MAX_UNDER_CHARS = 32;

/** Where one suggestion's Add stands: Claude is placing it, or it's on the list (under an item, or at the top). */
type AddState = { kind: "adding" } | { kind: "added"; under: string | null };

/** What an Add to TODOs button shows. */
export interface AddButton {
  label: string;
  /** The full name of the item it went under, for the tooltip. */
  title: string | undefined;
  disabled: boolean;
}

/**
 * The Add to TODOs buttons on a list of suggestions (a call's action items, or the TODOs in an answer): adds one
 * where Claude says it belongs, then shows "Added under ‘Deck’", or "Added ✓" at the top.
 * @returns add, the state of each button by its key, and the last problem.
 */
export function useAddToTodos() {
  const [states, setStates] = useState<ReadonlyMap<string, AddState>>(new Map());
  const [problem, setProblem] = useState<string | null>(null);

  /**
   * Sets one suggestion's state; null forgets it, so its button reads Add to TODOs again.
   * @param key The suggestion.
   * @param state Its state.
   */
  const put = (key: string, state: AddState | null) =>
    setStates((current) => {
      const next = new Map(current);
      if (state === null) {
        next.delete(key);
      } else {
        next.set(key, state);
      }
      return next;
    });

  /**
   * Adds a suggestion to the TODO list, under the open item Claude picks.
   * @param key The suggestion's key in the list.
   * @param todo The new item.
   */
  const add = async (key: string, todo: NewTodo) => {
    // Marked straight away, so a double-click adds it once.
    put(key, { kind: "adding" });
    try {
      const placed = await window.timeCenter.addPlacedTodo(todo);
      put(key, { kind: "added", under: placed.under });
      setProblem(null);
    } catch (error) {
      put(key, null);
      setProblem(readableError(error));
    }
  };

  /**
   * What a suggestion's button shows.
   * @param key The suggestion.
   * @returns Its label, tooltip and whether it's pressed already.
   */
  const button = (key: string): AddButton => {
    const state = states.get(key);
    if (!state) {
      return { label: "Add to TODOs", title: undefined, disabled: false };
    }
    if (state.kind === "adding") {
      return { label: "Adding…", title: "Claude is picking where it goes", disabled: true };
    }
    if (state.under === null) {
      return { label: "Added ✓", title: undefined, disabled: true };
    }
    const short = state.under.length > MAX_UNDER_CHARS ? `${state.under.slice(0, MAX_UNDER_CHARS - 1)}…` : state.under;
    return { label: `Added under “${short}”`, title: `Added under “${state.under}”`, disabled: true };
  };

  return { add, button, problem };
}
