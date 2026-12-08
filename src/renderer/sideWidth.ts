/** Where the width you dragged the RyanBot chat list to is kept between launches. */
export const SIDE_WIDTH_KEY = "ryanbot.sideWidth";

/** The narrowest the chat list can be dragged. */
export const MIN_SIDE_WIDTH = 180;

/** The chat leaves at least this much room for itself. */
export const MIN_CHAT_WIDTH = 360;

/** The divider (9 px) and the two 8 px gaps beside it; styles.css's `.ryanbot` uses the same 385 = 360 + 25. */
export const DIVIDER_ROOM = 25;

/** How far one arrow-key press moves the divider. */
export const SIDE_WIDTH_STEP = 24;

/**
 * Keeps a dragged chat-list width sensible: never narrower than the minimum, never so wide the chat is squeezed.
 * @param width The width asked for, in pixels.
 * @param available The width of the whole RyanBot area.
 * @returns The width to use.
 */
export function clampSideWidth(width: number, available: number): number {
  const widest = Math.max(MIN_SIDE_WIDTH, available - MIN_CHAT_WIDTH - DIVIDER_ROOM);
  return Math.round(Math.min(widest, Math.max(MIN_SIDE_WIDTH, width)));
}

/**
 * Reads the saved width.
 * @param stored What was saved, or null.
 * @returns The width, or null to use the automatic one that grows with the window.
 */
export function readSideWidth(stored: string | null): number | null {
  const width = Number(stored);
  return stored !== null && Number.isFinite(width) && width >= MIN_SIDE_WIDTH ? width : null;
}
