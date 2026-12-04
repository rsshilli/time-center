import { existsSync } from "node:fs";
import type { Todo } from "../../shared/ipc";
import { type HandoffDependencies, callContext, cutText } from "./handoff";
import type { TodoAction } from "./todoIpc";

/** Where Muse, Meta's assistant, is opened (confirmed by Ryan). */
export const MUSE_URL = "https://www.meta.ai";

/** Your personal browser, where you're signed in to Muse (assumed, not asked). */
export const PERSONAL_BROWSER = "/Applications/Microsoft Edge.app";

/** The longest message copied for Muse. */
export const MAX_MUSE_CHARS = 8_000;

/** What the "Send to Muse" action uses. */
export interface MuseActionDependencies {
  /** Where the call an item came from is read. */
  callTranscript: HandoffDependencies["callTranscript"];
  /** Runs a program; rejects when it fails. */
  run: HandoffDependencies["run"];
  /** Puts text on the clipboard. */
  copy(text: string): void;
}

/**
 * The TODO menu action that hands an item to Muse in your personal browser. Muse can't be typed into from here, so
 * the message is copied and Muse opened; you paste it (⌘V) and press Enter.
 * @param deps The call transcripts, a way to open the browser, and the clipboard.
 * @returns The action.
 */
export function museAction(deps: MuseActionDependencies): TodoAction {
  return {
    id: "muse",
    label: "Send to Muse (copies it, opens Muse)",
    unavailable: () => (existsSync(PERSONAL_BROWSER) ? null : "Install Microsoft Edge first"),
    run: async (todo) => {
      deps.copy(museText(todo, deps));
      await deps.run("/usr/bin/open", ["-a", PERSONAL_BROWSER, MUSE_URL], {});
      return { action: "muse", label: "Copied for Muse", url: null };
    },
  };
}

/**
 * The message for Muse: the ask, the item and the call it came from, cut to a length a chat box takes.
 * @param todo The item.
 * @param deps Where the call's transcript is read.
 * @returns The message.
 */
export function museText(todo: Todo, deps: Pick<MuseActionDependencies, "callTranscript">): string {
  const text = ["Help me get this done. It's a TODO from my list:", "", todo.markdown, ...callContext(todo, deps)].join("\n");
  return cutText(text, MAX_MUSE_CHARS);
}
