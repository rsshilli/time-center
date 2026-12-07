import { safeRule } from "./agentPolicy";

/** The setting holding the commands you chose "Always allow" for, as a JSON list like ["gh pr view", "git log"]. */
export const ALWAYS_COMMANDS_SETTING = "ryanbotAlwaysCommands";

/** The most rules kept, so a runaway list can't grow without end. */
const MAX_RULES = 200;

/** Where the rules are kept. */
export interface SettingsStore {
  getSetting(key: string): string | null;
  setSetting(key: string, value: string | null): void;
}

/**
 * The commands RyanBot may always run, kept across chats and restarts. You add one from an Allow card and remove it
 * in Settings.
 */
export class AlwaysCommands {
  /** @param store Where the list is kept. */
  constructor(private readonly store: SettingsStore) {}

  /** @returns The rules, oldest first. */
  list(): string[] {
    return parseAlwaysCommands(this.store.getSetting(ALWAYS_COMMANDS_SETTING));
  }

  /**
   * Adds rules, skipping ones already there.
   * @param rules e.g. ["gh pr view"].
   * @returns The whole list.
   */
  add(rules: string[]): string[] {
    return this.save([...this.list(), ...rules]);
  }

  /**
   * Removes one rule.
   * @param rule e.g. "gh pr view".
   * @returns The whole list.
   */
  remove(rule: string): string[] {
    return this.save(this.list().filter((kept) => kept !== rule));
  }

  /**
   * @param rules The new list.
   * @returns It, cleaned.
   */
  private save(rules: string[]): string[] {
    const cleaned = cleanRules(rules);
    this.store.setSetting(ALWAYS_COMMANDS_SETTING, JSON.stringify(cleaned));
    return cleaned;
  }
}

/**
 * Reads the stored list; a missing or damaged one is empty, so nothing is allowed by mistake.
 * @param raw The setting's JSON, or null.
 * @returns The rules.
 */
export function parseAlwaysCommands(raw: string | null): string[] {
  if (raw === null) {
    return [];
  }
  try {
    const value: unknown = JSON.parse(raw);
    return Array.isArray(value) ? cleanRules(value.filter((rule): rule is string => typeof rule === "string")) : [];
  } catch {
    return [];
  }
}

/**
 * @param rules Rules from anywhere.
 * @returns The ones an Allow card could have offered (see safeRule), each once, at most MAX_RULES.
 */
function cleanRules(rules: string[]): string[] {
  return [...new Set(rules.map((rule) => rule.trim().replace(/\s+/g, " ")).filter((rule) => safeRule(rule.split(" "))))].slice(-MAX_RULES);
}
