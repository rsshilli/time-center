import { BOT_INTRO, CHAT_PURPOSES, MAX_CHAT_CHARS, composeChatMessage, withTicketLink } from "../../src/shared/chatMessage";

describe("CHAT_PURPOSES", () => {
  it("should offer Ryan's four choices, in his order and words", () => {
    expect(CHAT_PURPOSES.map((purpose) => purpose.label)).toEqual([
      "Delegate this task to somebody",
      "Give an update on how it's going",
      "Share the Jira ticket that has been created",
      "Other",
    ]);
  });
});

describe("withTicketLink", () => {
  it("should add the ticket's link only when the message doesn't already have it", () => {
    expect(withTicketLink("Ticket's up.", "https://j/browse/QI-1")).toBe("Ticket's up. https://j/browse/QI-1");
    expect(withTicketLink("See https://j/browse/QI-1 please", "https://j/browse/QI-1")).toBe("See https://j/browse/QI-1 please");
  });

  it("should not mistake a longer ticket's link for this one", () => {
    expect(withTicketLink("See https://j/browse/QI-12", "https://j/browse/QI-1")).toBe("See https://j/browse/QI-12 https://j/browse/QI-1");
  });

  it("should trim a full-length message so the link still fits the limit", () => {
    const url = "https://j/browse/QI-1";
    const result = withTicketLink("a".repeat(MAX_CHAT_CHARS), url);
    expect(result.length).toBe(MAX_CHAT_CHARS);
    expect(result.endsWith(` ${url}`)).toBe(true);
  });
});

describe("composeChatMessage", () => {
  it("should start every message with the robot", () => {
    expect(composeChatMessage("Is the fix ready?", false)).toBe("🤖 Is the fix ready?");
  });

  it("should introduce RyanBot on a first post in a space", () => {
    expect(composeChatMessage("Is the fix ready?", true)).toBe(`🤖 ${BOT_INTRO} Is the fix ready?`);
  });

  it("should not introduce RyanBot twice when the message already names it", () => {
    expect(composeChatMessage("Hi, I'm RyanBot, Ryan's assistant. Is the fix ready?", true)).toBe("🤖 Hi, I'm RyanBot, Ryan's assistant. Is the fix ready?");
  });

  it("should still introduce RyanBot when the message only mentions it in passing", () => {
    expect(composeChatMessage("RyanBot will follow up.", true)).toBe(`🤖 ${BOT_INTRO} RyanBot will follow up.`);
  });

  it("should not double the robot when the message already starts with one", () => {
    expect(composeChatMessage("🤖  Is the fix ready?", false)).toBe("🤖 Is the fix ready?");
  });
});
