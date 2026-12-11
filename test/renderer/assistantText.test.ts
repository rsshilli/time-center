import { describe, expect, it } from "vitest";
import { parseInline, shortWhen, splitReply, upcomingWhen } from "../../src/renderer/assistantText";

describe("splitReply", () => {
  it("should keep the Markdown between code blocks whole, headings, lists and tables included", () => {
    const text = "## Today\nYou spent **6 h**.\n\n| Day | Hours |\n|---|---|\n| Mon | 3 |\n- one\n  - two";
    expect(splitReply(text)).toEqual([{ kind: "markdown", text }]);
  });

  it("should keep a fenced block exactly as written, with its language, between Markdown parts", () => {
    const reply = "Here it is:\n```TypeScript\nconst a = 1;\n\n  - not a list\n**not bold**\n```\nDone.";
    expect(splitReply(reply)).toEqual([
      { kind: "markdown", text: "Here it is:" },
      { kind: "code", lang: "typescript", text: "const a = 1;\n\n  - not a list\n**not bold**", open: false },
      { kind: "markdown", text: "Done." },
    ]);
  });

  it("should read a mermaid fence, a fence with no language, and a tilde fence", () => {
    expect(splitReply("```mermaid\ngraph LR\n  A --> B\n```")).toEqual([
      { kind: "code", lang: "mermaid", text: "graph LR\n  A --> B", open: false },
    ]);
    expect(splitReply("```\nplain\n```")).toEqual([{ kind: "code", lang: "", text: "plain", open: false }]);
    expect(splitReply("~~~sh\nls ```\n~~~")).toEqual([{ kind: "code", lang: "sh", text: "ls ```", open: false }]);
  });

  it("should show a fence still waiting for its end as an open code block", () => {
    expect(splitReply("Drawing:\n```mermaid\ngraph TD")).toEqual([
      { kind: "markdown", text: "Drawing:" },
      { kind: "code", lang: "mermaid", text: "graph TD", open: true },
    ]);
  });

  it("should leave triple backticks inside a line in the Markdown, and drop blank Markdown between blocks", () => {
    expect(splitReply("Use ```x``` here")).toEqual([{ kind: "markdown", text: "Use ```x``` here" }]);
    expect(splitReply("```\na\n```\n\n```\nb\n```").map((part) => part.kind)).toEqual(["code", "code"]);
  });
});

describe("parseInline", () => {
  it("should turn Markdown links and bare web addresses into links, leaving closing punctuation outside", () => {
    expect(parseInline("[Snagit Mac 2027 Version History](https://support.techsmith.com/hc/en-us/articles/50312981707277-Snagit-Mac-2027-Version-History)")).toEqual([
      { kind: "link", text: "Snagit Mac 2027 Version History", url: "https://support.techsmith.com/hc/en-us/articles/50312981707277-Snagit-Mac-2027-Version-History" },
    ]);
    expect(parseInline("See https://www.techsmith.com/snagit/whats-new/?current_page=1.")).toEqual([
      { kind: "plain", text: "See " },
      { kind: "link", text: "https://www.techsmith.com/snagit/whats-new/?current_page=1", url: "https://www.techsmith.com/snagit/whats-new/?current_page=1" },
      { kind: "plain", text: "." },
    ]);
    expect(parseInline("[Film](https://en.wikipedia.org/wiki/Up_(2009_film))")).toEqual([{ kind: "link", text: "Film", url: "https://en.wikipedia.org/wiki/Up_(2009_film)" }]);
  });

  it("should leave links that aren't web addresses as plain text", () => {
    expect(parseInline("[click](javascript:alert(1))").every((run) => run.kind === "plain")).toBe(true);
    expect(parseInline("[file](file:///etc/passwd)").every((run) => run.kind === "plain")).toBe(true);
  });

  it("should find bold and code runs and leave a lone asterisk alone", () => {
    expect(parseInline("Run `npm test` then **ship** it * now")).toEqual([
      { kind: "plain", text: "Run " },
      { kind: "code", text: "npm test" },
      { kind: "plain", text: " then " },
      { kind: "bold", text: "ship" },
      { kind: "plain", text: " it * now" },
    ]);
  });
});

describe("upcomingWhen", () => {
  const now = new Date(2026, 11, 1, 15).getTime();

  it("should name the day of a run tomorrow or later, not just its time", () => {
    expect(upcomingWhen(new Date(2026, 11, 1, 17).getTime(), now)).toMatch(/^today 5:00\sPM$/);
    expect(upcomingWhen(new Date(2026, 11, 2, 17).getTime(), now)).toMatch(/^tomorrow 5:00\sPM$/);
    expect(upcomingWhen(new Date(2026, 11, 4, 17).getTime(), now)).toMatch(/^Fri 5:00\sPM$/);
    expect(upcomingWhen(new Date(2026, 11, 20, 9).getTime(), now)).toMatch(/^Dec 20, 9:00\sAM$/);
  });
});

describe("shortWhen", () => {
  const now = new Date(2026, 11, 1, 15).getTime();

  it("should say a time today, Yesterday, a weekday this week, and a date before that", () => {
    expect(shortWhen(new Date(2026, 11, 1, 9, 5).getTime(), now)).toMatch(/^9:05\sAM$/);
    expect(shortWhen(new Date(2026, 10, 30, 22).getTime(), now)).toBe("Yesterday");
    expect(shortWhen(new Date(2026, 10, 27, 10).getTime(), now)).toBe("Friday");
    expect(shortWhen(new Date(2026, 10, 3, 10).getTime(), now)).toBe("Nov 3");
  });
});
