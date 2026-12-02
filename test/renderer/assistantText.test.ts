import { describe, expect, it } from "vitest";
import { parseAssistantText, parseInline, shortWhen, upcomingWhen } from "../../src/renderer/assistantText";

describe("parseAssistantText", () => {
  it("should split a reply into paragraphs and lists", () => {
    expect(parseAssistantText("You spent **6 h** on QI-12.\n\n- Monday 3 h\n- Tuesday 3 h\n1. First\n2. Second\nDone.")).toEqual([
      { kind: "paragraph", lines: [[{ kind: "plain", text: "You spent " }, { kind: "bold", text: "6 h" }, { kind: "plain", text: " on QI-12." }]] },
      { kind: "list", ordered: false, items: [[{ kind: "plain", text: "Monday 3 h" }], [{ kind: "plain", text: "Tuesday 3 h" }]] },
      { kind: "list", ordered: true, items: [[{ kind: "plain", text: "First" }], [{ kind: "plain", text: "Second" }]] },
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Done." }]] },
    ]);
  });

  it("should keep a paragraph's lines together and drop heading marks", () => {
    expect(parseAssistantText("## Today\nLine two")).toEqual([
      { kind: "paragraph", lines: [[{ kind: "plain", text: "Today" }], [{ kind: "plain", text: "Line two" }]] },
    ]);
  });

  it("should leave HTML as text", () => {
    expect(parseAssistantText("<b>hi</b>")).toEqual([{ kind: "paragraph", lines: [[{ kind: "plain", text: "<b>hi</b>" }]] }]);
  });
});

describe("parseInline", () => {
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
