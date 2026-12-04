import { describe, expect, it, vi } from "vitest";
import { type ChatReader, MAX_CHAT_DAYS, readChat } from "../../src/main/assistant/chatReader";
import type { ChatSpace } from "../../src/main/todos/googleChat";

const NOW = Date.parse("2026-12-04T15:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A fake Google Chat with Nate's direct message, a room and a group chat.
 * @param extra Changes to the fake.
 * @returns It, with spies.
 */
function fakeChat(extra: Partial<ChatReader> = {}) {
  const spaces: ChatSpace[] = [
    { name: "spaces/DM1", kind: "dm", label: "Nate Mason" },
    { name: "spaces/ROOM", kind: "room", label: "Engineering" },
    { name: "spaces/GRP", kind: "group", label: "Nate Mason, Jane Doe" },
  ];
  return {
    unavailable: () => null,
    findPeople: vi.fn(async (query: string) => (/nate/i.test(query) ? [{ email: "nate@example.com", name: "Nate Mason" }] : [])),
    directMessageWith: vi.fn(async (email: string) => (email === "nate@example.com" ? spaces[0] : null)),
    listSpaces: vi.fn(async () => spaces),
    getSpace: vi.fn(async (name: string) => spaces.find((space) => space.name === name) ?? null),
    readMessages: vi.fn(async () => [
      { at: NOW - 2 * DAY_MS, sender: "Ryan (you)", text: "Can we work on the levels of AI doc?", thread: null },
      { at: NOW - DAY_MS, sender: "Nate Mason", text: "Yes, Monday works", thread: null },
    ]),
    ...extra,
  } satisfies ChatReader;
}

describe("readChat", () => {
  it("should read the direct message with the person named, oldest first, with who wrote each message", async () => {
    const chat = fakeChat();

    const text = await readChat(chat, { with: "Nate", days: 7, limit: 50 }, NOW);

    expect(chat.readMessages).toHaveBeenCalledWith("spaces/DM1", NOW - 7 * DAY_MS, 50);
    expect(text).toMatch(/^Google Chat: Nate Mason \(direct message\) \(spaces\/DM1\)\. Messages from the last 7 days, oldest first \(2\):/);
    expect(text.indexOf("Ryan (you): Can we work")).toBeLessThan(text.indexOf("Nate Mason: Yes, Monday works"));
    expect(text).toContain("Other matches (ask for one by its exact name): Nate Mason, Jane Doe (group chat).");
  });

  it("should find a room by name, and say when nothing matches", async () => {
    const chat = fakeChat();
    await readChat(chat, { with: "engineering", days: 14, limit: 60 }, NOW);
    expect(chat.readMessages).toHaveBeenCalledWith("spaces/ROOM", NOW - 14 * DAY_MS, 60);
    const missed = await readChat(chat, { with: "Bob Smith", days: 14, limit: 60 }, NOW);
    expect(missed).toMatch(/^No Google Chat conversation matches "Bob Smith"/);
    // The list is there so a nickname ("Nate" for "Nathaniel Mason") can still be found on a second try.
    expect(missed).toContain("- Nate Mason (direct message)");
  });

  it("should list recent conversations when no one is named", async () => {
    const text = await readChat(fakeChat(), { with: null, days: 14, limit: 60 }, NOW);
    expect(text).toBe(
      "Your 3 most recently active Google Chat conversations:\n- Nate Mason (direct message)\n- Engineering (room)\n- Nate Mason, Jane Doe (group chat)",
    );
  });

  it("should keep days and messages within the limits, and say when older messages were cut off", async () => {
    const chat = fakeChat();
    const text = await readChat(chat, { with: "spaces/DM1", days: 10_000, limit: 2 }, NOW);
    expect(chat.readMessages).toHaveBeenCalledWith("spaces/DM1", NOW - MAX_CHAT_DAYS * DAY_MS, 2);
    expect(text).toContain("only the newest 2 were read, so older ones may be missing");
  });

  it("should refuse when Google Chat isn't signed in", async () => {
    await expect(readChat(fakeChat({ unavailable: () => "Sign in to Google Chat from QbDCode first" }), { with: "Nate", days: 7, limit: 5 }, NOW)).rejects.toThrow(
      /isn't set up: Sign in/,
    );
  });
});
