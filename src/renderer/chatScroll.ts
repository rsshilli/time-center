import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { AssistantTurn } from "../shared/assistant";

/** How close to the end (in pixels) the chat must be scrolled to count as showing its newest words. */
const END_SLACK_PX = 16;

/** What the chat screen needs to hold your place and point at new content. */
export interface ChatScroll {
  /** Goes on the scrolling element. */
  box: RefObject<HTMLDivElement | null>;
  /** Whether something arrived below what you can see. */
  newBelow: boolean;
  /** Goes on the scrolling element's onScroll. */
  onScroll: () => void;
  /** Scrolls to the newest content. */
  toEnd: () => void;
}

/**
 * Keeps the chat where you left it while replies come in, and says when there's something new below. It only moves by
 * itself when a chat is opened and when a message you just sent appears.
 * @param turns The open chat's turns.
 * @param justSent Set to true when you send a message; cleared here once that message is on screen.
 * @returns The scroll box's ref and handlers, and whether to show the pointer.
 */
export function useChatScroll(turns: readonly AssistantTurn[], justSent: RefObject<boolean>): ChatScroll {
  const box = useRef<HTMLDivElement>(null);
  const content = contentKey(turns);
  const newestOwn = newestOwnMessage(turns);
  const latest = useRef(content);
  latest.current = content;
  /** The content as it was when you last had the end in view; null until the chat has been drawn once. */
  const seen = useRef<string | null>(null);
  const ownSeen = useRef(newestOwn);
  const [newBelow, setNewBelow] = useState(false);

  /** Works out whether the end is in view, and so whether anything below it is new to you. */
  const check = useCallback(() => {
    if (box.current && isAtEnd(box.current)) {
      seen.current = latest.current;
    }
    setNewBelow(seen.current !== latest.current);
  }, []);

  /** Scrolls to the newest content. */
  const toEnd = useCallback(() => {
    if (box.current) {
      box.current.scrollTop = box.current.scrollHeight;
    }
    check();
  }, [check]);

  useEffect(() => {
    const opening = seen.current === null;
    const sent = justSent.current && newestOwn !== ownSeen.current;
    ownSeen.current = newestOwn;
    if (opening || sent) {
      justSent.current = false;
      seen.current = content;
      toEnd();
    } else {
      check();
    }
  }, [content, newestOwn, justSent, check, toEnd]);

  return { box, newBelow, onScroll: check, toEnd };
}

/**
 * Sums up what a chat shows, so two readings differ only when there's something new to read. Reactions, read marks and
 * the "working" dots don't count, and a check-in that took its words back leaves it as it was.
 * @param turns The chat's turns.
 * @returns A key that changes with the content.
 */
export function contentKey(turns: readonly AssistantTurn[]): string {
  return turns
    .map((turn) => [turn.id, turn.text.length, turn.steps.length, turn.approvals.length, turn.error?.length ?? 0, turn.nextSteps.length].join(":"))
    .join("|");
}

/**
 * Finds the newest message you typed yourself.
 * @param turns The chat's turns.
 * @returns Its id, or null when there is none.
 */
export function newestOwnMessage(turns: readonly AssistantTurn[]): number | null {
  return turns.findLast((turn) => turn.role === "user" && !turn.scheduled)?.id ?? null;
}

/**
 * Whether a scrolling element shows its end.
 * @param element The element's scroll measurements.
 * @returns True at the end, or within a few pixels of it.
 */
export function isAtEnd(element: Pick<HTMLElement, "scrollHeight" | "scrollTop" | "clientHeight">): boolean {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= END_SLACK_PX;
}
