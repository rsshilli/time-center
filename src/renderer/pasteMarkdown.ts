/** Tags that mean a copy has formatting worth keeping: lists, bold, headings, links. A copy without them pastes as plain text. */
const FORMATTED = /<(li|strong|b|h[1-6]|a\s[^>]*href)\b/i;

/** Tags whose contents are never text to paste. */
const SKIPPED = new Set(["script", "style", "head", "title", "meta", "template"]);

/** Tags that start a new paragraph. */
const BLOCKS = new Set(["p", "div", "blockquote", "section", "article", "header", "footer", "table", "tr", "h1", "h2", "h3", "h4", "h5", "h6"]);

/** One list being read: whether it's numbered, and the number its next item gets. */
interface OpenList {
  ordered: boolean;
  next: number;
}

/** A link being read: where its words start in the text so far, and where it goes. */
interface OpenLink {
  start: number;
  href: string;
}

/**
 * Turns what Claude Desktop or a web page put on the clipboard as HTML into the simple Markdown the chat shows:
 * `## heading`, `**bold**`, `` `code` ``, `- item` (indented for nested lists), `1. item` and `[words](https://…)`.
 * @param html The clipboard's HTML.
 * @returns The Markdown, or null when the copy has no formatting worth keeping (then the plain text pastes as usual).
 */
export function htmlToMarkdown(html: string): string | null {
  if (!FORMATTED.test(html)) {
    return null;
  }
  let out = "";
  let skipping = 0;
  let pre = 0;
  const lists: OpenList[] = [];
  const links: OpenLink[] = [];
  /** Ends the current line, unless the text is already at the start of one. */
  const newline = (): void => {
    out = out.replace(/[ \t]+$/, "");
    if (out !== "" && !out.endsWith("\n")) {
      out += "\n";
    }
  };
  /** Leaves an empty line before what comes next, unless inside a list. */
  const paragraph = (): void => {
    newline();
    if (out !== "" && !out.endsWith("\n\n") && lists.length === 0) {
      out += "\n";
    }
  };
  const tokens = html.replace(/<!--[\s\S]*?-->/g, "").match(/<\/?[a-zA-Z][a-zA-Z0-9]*\b[^>]*>|[^<]+|</g) ?? [];
  for (const token of tokens) {
    const tag = /^<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b([^>]*)>$/.exec(token);
    if (!tag) {
      if (skipping > 0) {
        continue;
      }
      const text = decodeEntities(token);
      if (pre > 0) {
        out += text;
        continue;
      }
      const flat = text.replace(/\s+/g, " ");
      out += out === "" || out.endsWith("\n") || out.endsWith(" ") ? flat.replace(/^ /, "") : flat;
      continue;
    }
    const closing = tag[1] === "/";
    const name = tag[2].toLowerCase();
    if (SKIPPED.has(name)) {
      // `<meta …>` has no closing tag, so only a tag that does close stops the skipping.
      if (name !== "meta") {
        skipping = Math.max(skipping + (closing ? -1 : 1), 0);
      }
      continue;
    }
    if (skipping > 0) {
      continue;
    }
    if (name === "br") {
      out = pre > 0 ? `${out}\n` : `${out.replace(/[ \t]+$/, "")}\n`;
    } else if (name === "pre") {
      if (closing) {
        pre = Math.max(pre - 1, 0);
        newline();
        out += "```";
        paragraph();
      } else {
        paragraph();
        out += "```\n";
        pre += 1;
      }
    } else if (/^h[1-6]$/.test(name)) {
      paragraph();
      if (!closing) {
        out += `${"#".repeat(Math.min(Number(name[1]) + 1, 6))} `;
      }
    } else if (BLOCKS.has(name)) {
      paragraph();
    } else if (name === "ul" || name === "ol") {
      if (closing) {
        lists.pop();
        if (lists.length === 0) {
          paragraph();
        }
      } else {
        if (lists.length === 0) {
          paragraph();
        }
        newline();
        lists.push({ ordered: name === "ol", next: Number(/\bstart\s*=\s*["']?(\d+)/i.exec(tag[3])?.[1] ?? 1) });
      }
    } else if (name === "li") {
      if (!closing) {
        newline();
        const list = lists[lists.length - 1] ?? { ordered: false, next: 1 };
        out += `${"  ".repeat(Math.max(lists.length - 1, 0))}${list.ordered ? `${list.next++}.` : "-"} `;
      }
    } else if (name === "strong" || name === "b") {
      out += "**";
    } else if (name === "code" && pre === 0) {
      out += "`";
    } else if (name === "a") {
      if (!closing) {
        links.push({ start: out.length, href: decodeEntities(/\bhref\s*=\s*"([^"]*)"|\bhref\s*=\s*'([^']*)'/i.exec(tag[3])?.slice(1).find((part) => part !== undefined) ?? "") });
      } else {
        const link = links.pop();
        if (link && /^https?:\/\//i.test(link.href)) {
          const words = out.slice(link.start).trim();
          out = `${out.slice(0, link.start)}${words === "" || words === link.href ? link.href : `[${words}](${link.href})`}`;
        }
      }
    }
  }
  return (
    out
      // `<strong>Full name: </strong>Ryan` → `**Full name:** Ryan`: spaces move outside the stars, empty bold goes.
      .replace(/\*\*([^\n]*?)\*\*/g, (_match, inner: string) => {
        const core = inner.trim();
        return core === "" ? inner : `${/^\s*/.exec(inner)?.[0] ?? ""}**${core}**${/\s*$/.exec(inner)?.[0] ?? ""}`;
      })
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim()
  );
}

/**
 * Turns `&amp;`, `&nbsp;`, `&#8217;` and the like back into the characters they stand for.
 * @param text HTML text.
 * @returns Plain text.
 */
function decodeEntities(text: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", mdash: "—", ndash: "–", hellip: "…", bull: "•" };
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code.startsWith("#x") || code.startsWith("#X")) {
      return String.fromCodePoint(parseInt(code.slice(2), 16));
    }
    if (code.startsWith("#")) {
      return String.fromCodePoint(Number(code.slice(1)));
    }
    return named[code.toLowerCase()] ?? match;
  });
}
