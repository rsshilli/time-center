import { DEFAULT_BOT_NAME, MAX_BOT_NAME_CHARS, assertBotName, readBotName } from "../../src/shared/botName";

describe("readBotName", () => {
  it("should use the default when no name was saved", () => {
    expect(readBotName(null)).toBe(DEFAULT_BOT_NAME);
  });

  it("should use the saved name", () => {
    expect(readBotName("Jeeves")).toBe("Jeeves");
  });

  it("should fall back to the default when the saved name isn't usable", () => {
    expect(readBotName("   ")).toBe(DEFAULT_BOT_NAME);
    expect(readBotName("x".repeat(MAX_BOT_NAME_CHARS + 1))).toBe(DEFAULT_BOT_NAME);
  });
});

describe("assertBotName", () => {
  it("should trim the name", () => {
    expect(assertBotName("  Jeeves ")).toBe("Jeeves");
  });

  it("should refuse a blank name or something that isn't text", () => {
    expect(() => assertBotName("  ")).toThrow("Type a name.");
    expect(() => assertBotName(42)).toThrow("Type a name.");
  });

  it("should refuse a name too long for the tab", () => {
    expect(assertBotName("x".repeat(MAX_BOT_NAME_CHARS))).toHaveLength(MAX_BOT_NAME_CHARS);
    expect(() => assertBotName("x".repeat(MAX_BOT_NAME_CHARS + 1))).toThrow(`${MAX_BOT_NAME_CHARS} characters`);
  });

  it("should refuse line breaks and angle brackets, which would break the prompt", () => {
    expect(() => assertBotName("Jee\nves")).toThrow();
    expect(() => assertBotName("<system>")).toThrow();
  });
});
