import { describe, expect, it } from "vitest";
import { parseAssistantText, parseInline, shortWhen, upcomingWhen } from "../../src/renderer/assistantText";

describe("parseAssistantText", () => {
  it("should split a reply into paragraphs and lists", () => {
    expect(parseAssistantText("You spent **6 h** on QI-12.\n\n- Monday 3 h\n- Tuesday 3 h\n1. First\n2. Second\nDone.")).toEqual([
      { kind: "paragraph", lines: [[{ kind: "plain", text: "You spent " }, { kind: "bold", text: "6 h" }, { kind: "plain", text: " on QI-12." }]] },
      { kind: "list", ordered: false, items: [[{ kind: "plain", text: "Monday 3 h" }], [{ kind: "plain", text: "Tuesday 3 h" }]], levels: [0, 0] },
      { kind: "list", ordered: true, items: [[{ kind: "plain", text: "First" }], [{ kind: "plain", text: "Second" }]], levels: [0, 0] },
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Done." }]] },
    ]);
  });

  it("should keep a paragraph's lines together and show a heading as a bold line", () => {
    expect(parseAssistantText("## Today\nLine two")).toEqual([
      { kind: "paragraph", lines: [[{ kind: "bold", text: "Today" }], [{ kind: "plain", text: "Line two" }]] },
    ]);
  });

  it("should keep nested bullets in their parent's list with how deep each one is", () => {
    expect(parseAssistantText("- **Truman:** intern\n  - You review his code.\n    - Twice a week\n- Paul")).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          [{ kind: "bold", text: "Truman:" }, { kind: "plain", text: " intern" }],
          [{ kind: "plain", text: "You review his code." }],
          [{ kind: "plain", text: "Twice a week" }],
          [{ kind: "plain", text: "Paul" }],
        ],
        levels: [0, 1, 2, 0],
      },
    ]);
  });

  it("should leave HTML as text", () => {
    expect(parseAssistantText("<b>hi</b>")).toEqual([{ kind: "paragraph", lines: [[{ kind: "plain", text: "<b>hi</b>" }]] }]);
  });

  it("should keep a fenced block exactly as written, with its language, between paragraphs", () => {
    const reply = "Here it is:\n```TypeScript\nconst a = 1;\n\n  - not a list\n**not bold**\n```\nDone.";
    expect(parseAssistantText(reply)).toEqual([
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Here it is:" }]] },
      { kind: "code", lang: "typescript", text: "const a = 1;\n\n  - not a list\n**not bold**", open: false },
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Done." }]] },
    ]);
  });

  it("should read a mermaid fence, a fence with no language, and a tilde fence", () => {
    expect(parseAssistantText("```mermaid\ngraph LR\n  A --> B\n```")).toEqual([
      { kind: "code", lang: "mermaid", text: "graph LR\n  A --> B", open: false },
    ]);
    expect(parseAssistantText("```\nplain\n```")).toEqual([{ kind: "code", lang: "", text: "plain", open: false }]);
    expect(parseAssistantText("~~~sh\nls ```\n~~~")).toEqual([{ kind: "code", lang: "sh", text: "ls ```", open: false }]);
  });

  it("should show a fence still waiting for its end as an open code block", () => {
    expect(parseAssistantText("Drawing:\n```mermaid\ngraph TD")).toEqual([
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Drawing:" }]] },
      { kind: "code", lang: "mermaid", text: "graph TD", open: true },
    ]);
  });

  it("should leave triple backticks inside a line as inline text, not a block", () => {
    expect(parseAssistantText("Use ```x``` here")[0].kind).toBe("paragraph");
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
