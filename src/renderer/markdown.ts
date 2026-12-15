import DOMPurify from "dompurify";
import { Marked, type Tokens } from "marked";
import { localImageUrl } from "../shared/ipc";

/**
 * The addresses a rendered reply may keep: web and mail links, pictures from this Mac, and inline pictures. DOMPurify
 * tests other attribute values (target="_blank", rel) against this too, so a value with no scheme at all also passes,
 * as in DOMPurify's own default; any other scheme (javascript:, file:) does not.
 */
const ALLOWED_URI = /^(?:https?:|mailto:|time-center-file:|data:image\/(?:png|jpe?g|gif|webp);|[^a-z]|[a-z+.-]+(?:[^a-z+.\-:]|$))/i;

/** A link to another part of the app (`#/ryanbot/12`, `#/todos`), which check-ins and reminders write. */
export const APP_LINK = /^#\/[a-z]+(?:\/\d+)?$/;

/**
 * GitHub-flavoured Markdown with single line breaks kept, as the chat always showed them. Links, pictures and raw
 * HTML go through our own rules below; everything else is marked's.
 */
const markdown = new Marked({
  gfm: true,
  breaks: true,
  renderer: {
    html: (token: Tokens.HTML | Tokens.Tag) => escapeHtml(token.text),
    link(token: Tokens.Link) {
      const words = this.parser.parseInline(token.tokens);
      const href = linkAddress(token.href);
      if (href === null) {
        return words;
      }
      if (APP_LINK.test(href)) {
        // Opened in this window by the chat's click handler.
        return `<a href="${escapeHtml(href)}" class="ryanbot-app-link">${words}</a>`;
      }
      // Opens in your browser: the window hands every new-window link to the Mac.
      return `<a href="${escapeHtml(href)}" target="_blank" rel="noreferrer" title="${escapeHtml(href)}">${words}</a>`;
    },
    image: (token: Tokens.Image) => pictureHtml(token.href, token.text),
  },
});

/**
 * Draws a piece of a reply's Markdown (headings, tables, lists, quotes, emphasis, links and pictures) as HTML the
 * chat can put on the page. Raw HTML in the text shows as text, only web and mail links stay links, and a picture
 * on this Mac (`![…](/Users/…/x.png)` or `~/…`) is shown through the app's own picture address. The result is
 * cleaned once more by DOMPurify, so nothing the model writes can run.
 * @param text The Markdown.
 * @returns Safe HTML.
 */
export function renderMarkdown(text: string): string {
  const html = markdown.parse(text, { async: false });
  return DOMPurify.sanitize(html, {
    // USE_PROFILES would throw away ADD_ATTR, so the defaults stay and SVG and MathML are forbidden by name.
    ALLOWED_URI_REGEXP: ALLOWED_URI,
    ADD_ATTR: ["target", "rel"],
    FORBID_TAGS: ["svg", "math", "style", "form", "button", "textarea", "select", "iframe", "object", "embed", "video", "audio"],
    FORBID_ATTR: ["style"],
  });
}

/**
 * Decides where a link may point.
 * @param href The address as written.
 * @returns The address when it is a web, mail or app link, else null (the words then show without a link).
 */
function linkAddress(href: string): string | null {
  const address = href.trim();
  return /^(?:https?:\/\/|mailto:)/i.test(address) || APP_LINK.test(address) ? address : null;
}

/**
 * Draws a picture. One on this Mac is fetched through the app's picture address, an inline `data:` picture is shown
 * as is, and a picture on the web (which the window may not load) becomes a link to it.
 * @param href Where the picture is.
 * @param alt Its description.
 * @returns The HTML.
 */
function pictureHtml(href: string, alt: string): string {
  const address = decodePath(href.trim());
  const label = escapeHtml(alt);
  if (/^(?:\/|~\/|file:\/\/)/i.test(address)) {
    return `<img src="${escapeHtml(localImageUrl(address))}" alt="${label}" title="${label}">`;
  }
  if (/^data:image\/(?:png|jpe?g|gif|webp);/i.test(address)) {
    return `<img src="${escapeHtml(address)}" alt="${label}" title="${label}">`;
  }
  if (/^https?:\/\//i.test(address)) {
    return `<a href="${escapeHtml(address)}" target="_blank" rel="noreferrer" title="${escapeHtml(address)}">${label || escapeHtml(address)}</a>`;
  }
  return label;
}

/**
 * Undoes %20-style escapes in a path, so `/My%20Pictures/x.png` and `</My Pictures/x.png>` find the same file.
 * @param path The path as written.
 * @returns It decoded, or unchanged when it isn't valid escaping (or is a `data:` picture).
 */
function decodePath(path: string): string {
  if (path.startsWith("data:")) {
    return path;
  }
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/**
 * Escapes text for HTML.
 * @param text The text.
 * @returns It with & < > " ' escaped.
 */
function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}
