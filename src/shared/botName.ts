/** The assistant's name until you pick another in Settings. */
export const DEFAULT_BOT_NAME = "RyanBot";

/** The longest name, in characters, so it fits on the tab. */
export const MAX_BOT_NAME_CHARS = 30;

/** Where the name is kept in the settings table. */
export const BOT_NAME_SETTING = "assistant.name";

/**
 * The name to use, from what's saved.
 * @param saved The saved setting, or null when none was saved.
 * @returns The saved name, or the default when nothing usable was saved.
 */
export function readBotName(saved: string | null): string {
  if (saved === null) {
    return DEFAULT_BOT_NAME;
  }
  try {
    return assertBotName(saved);
  } catch {
    return DEFAULT_BOT_NAME;
  }
}

/**
 * Checks a name typed in Settings.
 * @param input What came from the window.
 * @returns The name, trimmed.
 */
export function assertBotName(input: unknown): string {
  if (typeof input !== "string") {
    throw new Error("Type a name.");
  }
  const name = input.trim();
  if (name === "") {
    throw new Error("Type a name.");
  }
  if (name.length > MAX_BOT_NAME_CHARS) {
    throw new Error(`Keep the name to ${MAX_BOT_NAME_CHARS} characters.`);
  }
  if (/[\r\n\t<>]/.test(name)) {
    throw new Error("Use letters, numbers, spaces and simple punctuation.");
  }
  return name;
}
