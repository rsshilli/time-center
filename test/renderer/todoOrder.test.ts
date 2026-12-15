import { escapeMarkdown, hasWords, stepProgress } from "../../src/renderer/todoOrder";

describe("hasWords", () => {
  it("should say whether an item has more than whitespace and Markdown markers", () => {
    expect(hasWords("Send the keys")).toBe(true);
    expect(hasWords("- [x](y)")).toBe(true);
    expect(hasWords("")).toBe(false);
    expect(hasWords("  \n- \n**  **\n&nbsp;")).toBe(false);
  });
});

describe("escapeMarkdown", () => {
  it("should keep an action item's stars, underscores and brackets as plain text", () => {
    expect(escapeMarkdown("You: update *config* in my_file [now]")).toBe("You: update \\*config\\* in my\\_file \\[now\\]");
    expect(escapeMarkdown("Them: send the deck")).toBe("Them: send the deck");
  });
});

describe("stepProgress", () => {
  it("should count the ticked sub-steps at any depth, and say none for an item without them", () => {
    expect(stepProgress("Ship it\n\n- [x] build\n- [ ] test\n  - [X] unit\n  - [ ] e2e\n- plain bullet")).toEqual({ done: 2, total: 4 });
    expect(stepProgress("Ship it\n\n- plain bullet")).toBeNull();
  });
});
