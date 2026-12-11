import { useEffect, useMemo, useRef, useState } from "react";
import hljs from "highlight.js/lib/common";
import { cleanDiagramSvg, tooBigToDraw } from "./diagramSafety";
import { copyDiagramPicture } from "./diagramPicture";
import { BRAND_DIAGRAM_THEME, BRAND_FONT } from "./diagramTheme";

/** Fences that hold a diagram rather than code. */
const DIAGRAM_LANGS = new Set(["mermaid"]);

/** Counts diagrams drawn, so each gets an id no other has (React's useId has colons mermaid can't use). */
let diagramCount = 0;

/** The last diagram drawn or being drawn; each draw waits for it, since Mermaid holds one drawing area at a time. */
let drawing: Promise<unknown> = Promise.resolve();

/**
 * A fenced block from RyanBot's reply: a diagram when it is ```mermaid, otherwise code.
 * @param props.lang The fence's language, lower case ("" when none was given).
 * @param props.text What was between the fences.
 * @param props.open True while the closing fence has not arrived yet (the reply is still coming in).
 */
export function FencedBlock({ lang, text, open }: { lang: string; text: string; open: boolean }) {
  if (DIAGRAM_LANGS.has(lang)) {
    return <MermaidDiagram text={text} open={open} />;
  }
  return <CodeBlock lang={lang} text={text} plain={open} />;
}

/**
 * Code in a box with its language's colours, a label and a Copy button. Long lines scroll sideways.
 * @param props.lang The language, used for colours and the label.
 * @param props.text The code.
 * @param props.note A line shown above the code, e.g. why a diagram is shown as text.
 * @param props.plain True to skip colours, while the block is still arriving (colouring each chunk adds up).
 */
export function CodeBlock({ lang, text, note, plain = false }: { lang: string; text: string; note?: string; plain?: boolean }) {
  const coloured = useMemo(() => (plain ? null : colour(lang, text)), [lang, text, plain]);
  return (
    <div className="ryanbot-code">
      <div className="ryanbot-code-bar">
        <span className="ryanbot-code-lang">{lang === "" ? "text" : lang}</span>
        <CopyButton write={() => navigator.clipboard.writeText(text)} />
      </div>
      {note !== undefined && <div className="ryanbot-code-note">{note}</div>}
      <pre>
        {coloured === null ? (
          <code>{text}</code>
        ) : (
          // highlight.js escapes the code itself; the HTML it returns holds only its own <span>s.
          <code className="hljs" dangerouslySetInnerHTML={{ __html: coloured }} />
        )}
      </pre>
    </div>
  );
}

/**
 * Draws a Mermaid diagram as a picture, with buttons to see its source and copy it. While the reply is still
 * arriving it shows the source, since a half-written diagram can't be drawn. If Mermaid can't draw it, the
 * source is shown with the reason.
 * @param props.text The diagram's Mermaid source.
 * @param props.open True while the reply is still coming in.
 */
function MermaidDiagram({ text, open }: { text: string; open: boolean }) {
  const [svg, setSvg] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [showSource, setShowSource] = useState(false);
  const pictureRef = useRef<HTMLDivElement>(null);
  const tooBig = tooBigToDraw(text);

  /** Copies the diagram as a picture: what Copy does while the diagram (not its source) is showing. */
  async function copyPicture() {
    const drawn = pictureRef.current?.querySelector("svg");
    if (!drawn) {
      throw new Error("The diagram isn't drawn yet.");
    }
    await copyDiagramPicture(drawn);
  }

  useEffect(() => {
    if (open || tooBig !== null) {
      return;
    }
    let cancelled = false;
    drawDiagram(text).then(
      (drawn) => {
        if (!cancelled) {
          setSvg(drawn);
          setProblem(null);
        }
      },
      (error: unknown) => {
        if (!cancelled) {
          setSvg(null);
          setProblem(error instanceof Error ? error.message : String(error));
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, [text, open, tooBig]);

  if (open) {
    return <CodeBlock lang="mermaid" text={text} plain note="Drawing the diagram once it's finished…" />;
  }
  if (tooBig !== null) {
    return <CodeBlock lang="mermaid" text={text} note={`Not drawn: ${tooBig}.`} />;
  }
  if (problem !== null) {
    return <CodeBlock lang="mermaid" text={text} note={`Couldn't draw this diagram: ${firstLine(problem)}`} />;
  }
  if (svg === null) {
    return <div className="ryanbot-diagram ryanbot-diagram-loading">Drawing the diagram…</div>;
  }
  return (
    <div className="ryanbot-diagram">
      <div className="ryanbot-code-bar">
        <span className="ryanbot-code-lang">diagram</span>
        <span className="ryanbot-code-actions">
          <button type="button" className="ryanbot-code-button" onClick={() => setShowSource((shown) => !shown)}>
            {showSource ? "Show diagram" : "Show source"}
          </button>
          <CopyButton write={showSource ? () => navigator.clipboard.writeText(text) : copyPicture} />
        </span>
      </div>
      {showSource ? (
        <pre>
          <code>{text}</code>
        </pre>
      ) : (
        // Mermaid runs with securityLevel "strict", and cleanDiagramSvg strips links and forms after it; clicks are
        // swallowed as well, so nothing in a diagram can open the browser or submit anything.
        <div ref={pictureRef} className="ryanbot-diagram-picture" onClickCapture={swallow} onSubmitCapture={swallow} dangerouslySetInnerHTML={{ __html: svg }} />
      )}
    </div>
  );
}

/**
 * A button that puts something on the clipboard and says "Copied" for a moment, or "Couldn't copy" if it failed.
 * @param props.write Puts it on the clipboard.
 */
function CopyButton({ write }: { write: () => Promise<void> }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setState("idle"), 1500);
    return () => window.clearTimeout(timer);
  }, [state]);

  /** Copies, then says whether it worked. */
  async function copy() {
    try {
      await write();
      setState("copied");
    } catch {
      setState("failed");
    }
  }

  return (
    <button type="button" className="ryanbot-code-button" onClick={() => void copy()}>
      {state === "copied" ? "Copied" : state === "failed" ? "Couldn't copy" : "Copy"}
    </button>
  );
}

/**
 * Stops a click or submit inside a diagram from doing anything.
 * @param event The click or submit.
 */
function swallow(event: { preventDefault: () => void }) {
  event.preventDefault();
}

/**
 * Colours code with highlight.js.
 * @param lang The language name or alias.
 * @param text The code.
 * @returns highlight.js's HTML, or null when the language is unknown (the code is then shown plain).
 */
function colour(lang: string, text: string): string | null {
  if (lang === "" || hljs.getLanguage(lang) === undefined) {
    return null;
  }
  return hljs.highlight(text, { language: lang, ignoreIllegals: true }).value;
}

/**
 * Draws Mermaid source as SVG, one diagram at a time. Mermaid is loaded the first time a diagram is needed, so the
 * chat opens as fast as before.
 * @param text The Mermaid source.
 * @returns The cleaned SVG markup.
 */
function drawDiagram(text: string): Promise<string> {
  const next = drawing.then(
    () => drawNow(text),
    () => drawNow(text),
  );
  drawing = next.catch(() => undefined);
  return next;
}

/**
 * Draws one diagram in an off-screen box (Mermaid needs it in the page to measure text), then removes the box.
 * Always in QbDVision's brand colours on the brand's off-white, in dark mode too: the brand has dark text for
 * light colours only, so the picture keeps its light page the way a slide would.
 * @param text The Mermaid source.
 * @returns The cleaned SVG markup.
 */
async function drawNow(text: string): Promise<string> {
  const mermaid = (await import("mermaid")).default;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: "base",
    themeVariables: BRAND_DIAGRAM_THEME,
    suppressErrorRendering: true,
    // Protected keys: a diagram's own %%{init}%% can't raise them.
    maxTextSize: 20000,
    maxEdges: 300,
    fontFamily: BRAND_FONT,
  });
  diagramCount += 1;
  const box = document.createElement("div");
  box.setAttribute("aria-hidden", "true");
  box.style.cssText = "position:fixed;left:-10000px;top:0;width:1000px;visibility:hidden;";
  document.body.appendChild(box);
  try {
    const { svg } = await mermaid.render(`ryanbot-diagram-${diagramCount}`, text, box);
    return cleanDiagramSvg(svg);
  } finally {
    box.remove();
  }
}

/**
 * The first line of an error, since Mermaid's parse errors carry a long picture of the source after it.
 * @param message The error message.
 * @returns Its first non-blank line.
 */
function firstLine(message: string): string {
  return message.split("\n").find((line) => line.trim() !== "") ?? message;
}
