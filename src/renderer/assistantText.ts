/** A run of inline text: plain, bold, code, or a web link (with its address in `url`). */
export interface Inline {
  kind: "plain" | "bold" | "code" | "link";
  text: string;
  url?: string;
}

/** A block of a reply: a paragraph, or a list. */
export type TextBlock =
  | { kind: "paragraph"; lines: Inline[][] }
  /** `levels[i]` is how far item i is nested: 0 for a top bullet, 1 for one indented under it, and so on. */
  | { kind: "list"; ordered: boolean; items: Inline[][]; levels: number[] };

/**
 * Reads the little Markdown RyanBot is allowed (**bold**, `code`, lists with "- " or "1. ") into blocks the chat
 * draws as React elements, so nothing it writes is ever put into the page as HTML.
 * @param text The reply.
 * @returns Its blocks.
 */
export function parseAssistantText(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const bullet = /^(\s*)[-*•]\s+(.*)$/.exec(line);
    const numbered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (bullet || numbered) {
      const found = (bullet ?? numbered)!;
      const ordered = numbered !== null && bullet === null;
      const item = parseInline(found[2]);
      // Two spaces (or a tab) per level, as Markdown nests lists.
      const level = Math.min(Math.floor(found[1].replace(/\t/g, "  ").length / 2), 4);
      // A nested item keeps its parent's list going even when it's numbered under bullets, or the other way round.
      if (last?.kind === "list" && (last.ordered === ordered || level > 0)) {
        last.items.push(item);
        last.levels.push(level);
      } else {
        blocks.push({ kind: "list", ordered, items: [item], levels: [level] });
      }
      continue;
    }
    if (line.trim() === "") {
      blocks.push({ kind: "paragraph", lines: [] });
      continue;
    }
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    // A heading reads as a bold line: the chat has no type sizes of its own.
    const runs = heading ? parseInline(heading[1]).map((run): Inline => (run.kind === "plain" ? { ...run, kind: "bold" } : run)) : parseInline(line);
    if (last?.kind === "paragraph") {
      last.lines.push(runs);
    } else {
      blocks.push({ kind: "paragraph", lines: [runs] });
    }
  }
  return blocks.filter((block) => (block.kind === "paragraph" ? block.lines.length > 0 : true));
}

/**
 * Splits a line into plain, **bold**, `code` and link runs. Links are `[words](https://…)` or a bare web address;
 * only http and https count, so a `javascript:` or `file:` link stays plain text.
 * @param line The line.
 * @returns Its runs.
 */
export function parseInline(line: string): Inline[] {
  const runs: Inline[] = [];
  // An address may hold one pair of brackets (Wikipedia's "…_(film)"); a bare one stops before closing punctuation.
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\((https?:\/\/[^\s()]*(?:\([^\s()]*\)[^\s()]*)*)\)|(https?:\/\/[^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*[^\s<>().,;:!?'"])/g;
  let at = 0;
  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    if (match.index > at) {
      runs.push({ kind: "plain", text: line.slice(at, match.index) });
    }
    if (match[1] !== undefined) {
      runs.push({ kind: "bold", text: match[1] });
    } else if (match[2] !== undefined) {
      runs.push({ kind: "code", text: match[2] });
    } else if (match[3] !== undefined) {
      runs.push({ kind: "link", text: match[3], url: match[4] });
    } else {
      runs.push({ kind: "link", text: match[5], url: match[5] });
    }
    at = match.index + match[0].length;
  }
  if (at < line.length) {
    runs.push({ kind: "plain", text: line.slice(at) });
  }
  return runs;
}

/**
 * Says when a scheduled task runs next.
 * @param at When.
 * @param now The current time.
 * @returns "today 5:00 PM", "tomorrow 5:00 PM", "Fri 5:00 PM" within the week, else "Dec 8, 5:00 PM".
 */
export function upcomingWhen(at: number, now: number): string {
  const clock = new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const daysAhead = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (daysAhead <= 0) {
    return `today ${clock}`;
  }
  if (daysAhead === 1) {
    return `tomorrow ${clock}`;
  }
  if (daysAhead < 7) {
    return `${new Date(at).toLocaleDateString([], { weekday: "short" })} ${clock}`;
  }
  return `${new Date(at).toLocaleDateString([], { month: "short", day: "numeric" })}, ${clock}`;
}

/**
 * Says when a conversation was last used, for the list down the side.
 * @param at When.
 * @param now The current time.
 * @returns "2:15 PM" today, "Yesterday", a weekday this week, else "Nov 3".
 */
export function shortWhen(at: number, now: number): string {
  const day = new Date(at);
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const start = new Date(at);
  start.setHours(0, 0, 0, 0);
  const daysAgo = Math.round((today.getTime() - start.getTime()) / 86_400_000);
  if (daysAgo <= 0) {
    return day.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  }
  if (daysAgo === 1) {
    return "Yesterday";
  }
  if (daysAgo < 7) {
    return day.toLocaleDateString([], { weekday: "long" });
  }
  return day.toLocaleDateString([], { month: "short", day: "numeric" });
}
