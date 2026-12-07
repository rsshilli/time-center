import { describe, expect, it } from "vitest";
import { ALWAYS_COMMANDS_SETTING, AlwaysCommands, parseAlwaysCommands } from "../../src/main/assistant/alwaysCommands";

/**
 * A settings store held in memory.
 * @returns It, with the raw values.
 */
function memorySettings() {
  const values = new Map<string, string>();
  return {
    values,
    getSetting: (key: string) => values.get(key) ?? null,
    setSetting: (key: string, value: string | null) => {
      if (value === null) {
        values.delete(key);
      } else {
        values.set(key, value);
      }
    },
  };
}

describe("AlwaysCommands", () => {
  it("should add rules once each, keep them in the setting, and remove one", () => {
    const settings = memorySettings();
    const rules = new AlwaysCommands(settings);

    expect(rules.add(["gh pr view", "gh pr diff"])).toEqual(["gh pr view", "gh pr diff"]);
    expect(rules.add(["gh pr view", "git log"])).toEqual(["gh pr view", "gh pr diff", "git log"]);
    expect(JSON.parse(settings.values.get(ALWAYS_COMMANDS_SETTING)!)).toEqual(["gh pr view", "gh pr diff", "git log"]);
    expect(new AlwaysCommands(settings).remove("gh pr diff")).toEqual(["gh pr view", "git log"]);
  });

  it("should drop rules a card could never offer: a program alone, one off the list, or too many words", () => {
    const rules = new AlwaysCommands(memorySettings());
    expect(rules.add(["", "rm -rf ~", "gh pr view 6500", "gh  pr   view", "git", "bash -c", "sudo rm", "gh api", "gh repo", "git log main", "a b c d"])).toEqual(["gh pr view"]);
  });
});

describe("parseAlwaysCommands", () => {
  it("should read a missing or damaged setting as no rules, so nothing is allowed by mistake", () => {
    expect(parseAlwaysCommands(null)).toEqual([]);
    expect(parseAlwaysCommands("{nope")).toEqual([]);
    expect(parseAlwaysCommands('{"gh":1}')).toEqual([]);
    expect(parseAlwaysCommands('["git log", 3]')).toEqual(["git log"]);
  });
});
