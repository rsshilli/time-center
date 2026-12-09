import { describe, expect, it } from "vitest";
import { htmlToMarkdown } from "../../src/renderer/pasteMarkdown";

describe("htmlToMarkdown", () => {
  it("should keep the headings, bold labels and nested bullets of a Claude Desktop copy", () => {
    const html =
      '<meta charset="utf-8"><!--StartFragment--><p>Here’s everything saved in memory about you, Ryan.</p>' +
      "<h2>Identity</h2><ul><li><strong>Full name: </strong>Ryan Sterling Shillington</li><li><strong>Role:</strong> CTO &amp; co-founder</li></ul>" +
      "<h2>Your team</h2><ul><li><strong>Truman:</strong> remote AI/ML intern<ul><li>You review most of his code.</li><li>He leaves Dec&nbsp;19.</li></ul></li></ul>" +
      '<ol><li>First</li><li>See <a href="https://example.com/doc">the doc</a></li></ol><!--EndFragment-->';
    expect(htmlToMarkdown(html)).toBe(
      [
        "Here’s everything saved in memory about you, Ryan.",
        "",
        "### Identity",
        "",
        "- **Full name:** Ryan Sterling Shillington",
        "- **Role:** CTO & co-founder",
        "",
        "### Your team",
        "",
        "- **Truman:** remote AI/ML intern",
        "  - You review most of his code.",
        "  - He leaves Dec 19.",
        "",
        "1. First",
        "2. See [the doc](https://example.com/doc)",
      ].join("\n"),
    );
  });

  it("should keep inline code, line breaks and code blocks, and drop links that aren't web addresses", () => {
    const html = '<p><b>Run</b> <code>npm test</code><br>then this:</p><pre><code>if (x) {\n  y();\n}</code></pre><p><a href="javascript:alert(1)">click</a></p>';
    expect(htmlToMarkdown(html)).toBe("**Run** `npm test`\nthen this:\n\n```\nif (x) {\n  y();\n}\n```\n\nclick");
  });

  it("should leave a copy with no formatting, like code from an editor, to paste as plain text", () => {
    expect(htmlToMarkdown('<div style="color:#333"><span>const a = 1;</span><br><span>  return a;</span></div>')).toBeNull();
    expect(htmlToMarkdown("just words")).toBeNull();
  });
});
