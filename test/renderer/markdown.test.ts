// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../../src/renderer/markdown";

/**
 * Renders Markdown into a detached element, so assertions read the DOM the chat would show.
 * @param text The Markdown.
 * @returns The element holding the result.
 */
function rendered(text: string): HTMLElement {
  const box = document.createElement("div");
  box.innerHTML = renderMarkdown(text);
  return box;
}

describe("renderMarkdown", () => {
  it("should draw headings, emphasis, strikethrough, quotes, rules, nested lists and tables", () => {
    const box = rendered(
      "# Title\n## Part\nSome *italic*, **bold** and ~~gone~~ text.\n\n> quoted\n\n---\n\n- one\n  - two\n1. first\n\n| Day | Hours |\n|---|---|\n| Mon | 3 |",
    );
    expect(box.querySelector("h1")?.textContent).toBe("Title");
    expect(box.querySelector("h2")?.textContent).toBe("Part");
    expect(box.querySelector("em")?.textContent).toBe("italic");
    expect(box.querySelector("strong")?.textContent).toBe("bold");
    expect(box.querySelector("del")?.textContent).toBe("gone");
    expect(box.querySelector("blockquote")?.textContent?.trim()).toBe("quoted");
    expect(box.querySelector("hr")).not.toBeNull();
    expect(box.querySelector("ul ul li")?.textContent).toBe("two");
    expect(box.querySelector("ol li")?.textContent).toBe("first");
    expect([...box.querySelectorAll("th")].map((cell) => cell.textContent)).toEqual(["Day", "Hours"]);
    expect([...box.querySelectorAll("td")].map((cell) => cell.textContent)).toEqual(["Mon", "3"]);
  });

  it("should keep a single line break as a break, as the chat always has", () => {
    expect(rendered("Line one\nLine two").querySelector("p br")).not.toBeNull();
  });

  it("should show a picture on this Mac through the app's picture address, by full path, ~/ path or file:// address", () => {
    const box = rendered(
      "![Flow](/Users/ryan/RyanBot/diagrams/flow.png)\n\n![Home](~/Pictures/a.png)\n\n![File](file:///Users/ryan/b.jpg)\n\n![Spaced](</Users/ryan/My Pictures/c.png>)",
    );
    const sources = [...box.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(sources).toEqual([
      `time-center-file://local/${encodeURIComponent("/Users/ryan/RyanBot/diagrams/flow.png")}`,
      `time-center-file://local/${encodeURIComponent("~/Pictures/a.png")}`,
      `time-center-file://local/${encodeURIComponent("file:///Users/ryan/b.jpg")}`,
      `time-center-file://local/${encodeURIComponent("/Users/ryan/My Pictures/c.png")}`,
    ]);
    expect(box.querySelector("img")?.getAttribute("alt")).toBe("Flow");
  });

  it("should turn a picture on the web into a link to it, and show a picture with no usable address as its words", () => {
    const box = rendered("![Chart](https://example.com/c.png) ![Rel](pics/x.png)");
    expect(box.querySelector("img")).toBeNull();
    expect(box.querySelector("a")?.getAttribute("href")).toBe("https://example.com/c.png");
    expect(box.textContent).toContain("Rel");
  });

  it("should keep web and mail links as links that open outside, and show any other link as its words", () => {
    const box = rendered("[Docs](https://example.com/a_(b)) <https://x.dev> [Mail](mailto:a@b.co) [Bad](javascript:alert(1)) [Local](/etc/passwd)");
    const links = [...box.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["https://example.com/a_(b)", "https://x.dev", "mailto:a@b.co"]);
    expect(links.every((link) => link.getAttribute("target") === "_blank" && link.getAttribute("rel") === "noreferrer")).toBe(true);
    expect(box.textContent).toContain("Bad");
    expect(box.textContent).toContain("Local");
  });

  it("should keep links to a chat or tab of the app as in-window links, and nothing that only looks like one", () => {
    const box = rendered("[Deck review](#/ryanbot/12) · [Open TODOs](#/todos) · [Odd](#/ryanbot/12/x) · [Hash](#top) · [Js](#/x\"onclick=\"a)");
    const links = [...box.querySelectorAll("a")];
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["#/ryanbot/12", "#/todos"]);
    expect(links.every((link) => link.getAttribute("target") === null)).toBe(true);
    expect(box.textContent).toContain("Odd");
    expect(box.querySelector("[onclick]")).toBeNull();
  });

  it("should show raw HTML as text and never let a script, handler or hostile address through", () => {
    const box = rendered(
      '<b>hi</b>\n\n<img src=x onerror="alert(1)">\n\n<script>alert(1)</script>\n\n![x" onerror="alert(1)](/Users/r/a.png)\n\n![d](data:image/svg+xml;base64,PHN2Zz4=)',
    );
    expect(box.querySelector("b")).toBeNull();
    expect(box.querySelector("script")).toBeNull();
    expect(box.textContent).toContain("<b>hi</b>");
    expect(box.textContent).toContain("<script>");
    const images = [...box.querySelectorAll("img")];
    expect(images.every((img) => img.getAttribute("onerror") === null)).toBe(true);
    expect(images.map((img) => img.getAttribute("src")?.split(":")[0])).toEqual(["time-center-file"]);
  });
});
