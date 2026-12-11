import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

/** Where the window sat and how big it was, ignoring maximized or full screen. */
export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The window's layout when it last closed, so it opens the same way next time. */
export interface WindowLayout {
  bounds: WindowBounds;
  maximized: boolean;
  fullScreen: boolean;
}

/** The size a window opens at when nothing was saved or the saved place is off every screen. */
export const DEFAULT_SIZE = { width: 1000, height: 820 };

/**
 * Reads the saved layout.
 * @param file The layout file.
 * @returns The layout, or null when there is none or it can't be read.
 */
export function readLayout(file: string): WindowLayout | null {
  try {
    return parseLayout(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

/**
 * Saves the layout, writing a temporary file first so a crash mid-write never leaves half a file.
 * @param file The layout file.
 * @param layout The layout to save.
 */
export function writeLayout(file: string, layout: WindowLayout): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  writeFileSync(temporary, JSON.stringify(layout));
  renameSync(temporary, file);
}

/**
 * Checks a parsed file has the layout's shape, so a hand-edited or damaged file is ignored rather than trusted.
 * @param value What the file held.
 * @returns The layout, or null.
 */
export function parseLayout(value: unknown): WindowLayout | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const { bounds, maximized, fullScreen } = value as Record<string, unknown>;
  if (typeof bounds !== "object" || bounds === null || typeof maximized !== "boolean" || typeof fullScreen !== "boolean") {
    return null;
  }
  const { x, y, width, height } = bounds as Record<string, unknown>;
  const numbers = [x, y, width, height];
  if (!numbers.every((n) => typeof n === "number" && Number.isFinite(n)) || (width as number) < 200 || (height as number) < 150) {
    return null;
  }
  return { bounds: { x: x as number, y: y as number, width: width as number, height: height as number }, maximized, fullScreen };
}

/**
 * Whether enough of the saved window lands on a screen that's still connected to grab and move it: at least
 * 100×50 points of it on one screen. A window saved on a monitor since unplugged would otherwise open out of sight.
 * @param bounds The saved bounds.
 * @param screens Each connected screen's work area.
 * @returns True when it can be put back where it was.
 */
export function isOnScreen(bounds: WindowBounds, screens: WindowBounds[]): boolean {
  return screens.some((area) => {
    const overlapWidth = Math.min(bounds.x + bounds.width, area.x + area.width) - Math.max(bounds.x, area.x);
    const overlapHeight = Math.min(bounds.y + bounds.height, area.y + area.height) - Math.max(bounds.y, area.y);
    return overlapWidth >= 100 && overlapHeight >= 50;
  });
}
