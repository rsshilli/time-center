/** A run of inline text: plain, bold or code. */
export interface Inline {
  kind: "plain" | "bold" | "code";
  text: string;
}

/** A block of a reply: a paragraph, or a list. */
export type TextBlock = { kind: "paragraph"; lines: Inline[][] } | { kind: "list"; ordered: boolean; items: Inline[][] };

/**
 * Reads the little Markdown RyanBot is allowed (**bold**, `code`, lists with "- " or "1. ") into blocks the chat
 * draws as React elements, so nothing it writes is ever put into the page as HTML.
 * @param text The reply.
 * @returns Its blocks.
 */
export function parseAssistantText(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  for (const line of text.replace(/\r\n/g, "\n").split("\n")) {
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    const last = blocks[blocks.length - 1];
    if (bullet || numbered) {
      const ordered = numbered !== null && bullet === null;
      const item = parseInline((bullet ?? numbered)![1]);
      if (last?.kind === "list" && last.ordered === ordered) {
        last.items.push(item);
      } else {
        blocks.push({ kind: "list", ordered, items: [item] });
      }
      continue;
    }
    if (line.trim() === "") {
      blocks.push({ kind: "paragraph", lines: [] });
      continue;
    }
    const heading = line.replace(/^#{1,6}\s+/, "");
    if (last?.kind === "paragraph") {
      last.lines.push(parseInline(heading));
    } else {
      blocks.push({ kind: "paragraph", lines: [parseInline(heading)] });
    }
  }
  return blocks.filter((block) => (block.kind === "paragraph" ? block.lines.length > 0 : true));
}

/**
 * Splits a line into plain, **bold** and `code` runs.
 * @param line The line.
 * @returns Its runs.
 */
export function parseInline(line: string): Inline[] {
  const runs: Inline[] = [];
  const pattern = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let at = 0;
  for (let match = pattern.exec(line); match !== null; match = pattern.exec(line)) {
    if (match.index > at) {
      runs.push({ kind: "plain", text: line.slice(at, match.index) });
    }
    runs.push(match[1] !== undefined ? { kind: "bold", text: match[1] } : { kind: "code", text: match[2] });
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
