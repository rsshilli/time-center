import DOMPurify from "dompurify";

/** Longest diagram source drawn; bigger ones are shown as code, since layout runs on the chat's own thread. */
export const MAX_DIAGRAM_CHARS = 8000;

/** Most lines drawn, for the same reason. */
export const MAX_DIAGRAM_LINES = 300;

/**
 * Elements a diagram never needs: anything that makes a working form. Links (<a>) stay, because Mermaid puts a
 * linked box's position on its <a>; without href (dropped below) an <a> is an inert group that goes nowhere.
 */
const FORBIDDEN_TAGS = ["form", "input", "button", "textarea", "select", "option", "iframe", "object", "embed", "script"];

/** Attributes that point somewhere or submit something. */
const FORBIDDEN_ATTRS = ["href", "xlink:href", "action", "formaction", "src", "srcset", "target", "ping"];

/**
 * Cleans Mermaid's SVG a second time before it goes into the page. Mermaid's strict mode stops scripts, but its
 * own cleaning keeps links ("click A href …") and HTML forms in labels, and a reply can repeat words from a web page
 * or an email. So a diagram could show a fake "Allow" button or a link that opens the browser. This keeps the
 * drawing and drops every link address, form, image source and external reference, keeping the words.
 * @param svg Mermaid's SVG markup.
 * @param purify The DOMPurify to use (tests pass one bound to their own window).
 * @returns SVG markup safe to put in the chat.
 */
export function cleanDiagramSvg(svg: string, purify: typeof DOMPurify = DOMPurify): string {
  return purify.sanitize(svg, {
    USE_PROFILES: { svg: true, svgFilters: true, html: true },
    ADD_TAGS: ["foreignObject", "foreignobject"],
    // Mermaid writes box labels as HTML inside <foreignObject>; without this DOMPurify empties every label.
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_TAGS: FORBIDDEN_TAGS,
    FORBID_ATTR: FORBIDDEN_ATTRS,
    KEEP_CONTENT: true,
  });
}

/**
 * Whether a diagram is too big to draw safely; it is then shown as code instead.
 * @param text The Mermaid source.
 * @returns The reason it is too big, or null when it can be drawn.
 */
export function tooBigToDraw(text: string): string | null {
  if (text.length > MAX_DIAGRAM_CHARS) {
    return `it's too long to draw here (${text.length.toLocaleString()} characters)`;
  }
  const lines = text.split("\n").length;
  if (lines > MAX_DIAGRAM_LINES) {
    return `it's too long to draw here (${lines} lines)`;
  }
  return null;
}
