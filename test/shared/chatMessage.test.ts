import { CHAT_PURPOSES, MAX_CHAT_CHARS, botIntro, composeChatMessage, withTicketLink } from "../../src/shared/chatMessage";

const BOT_INTRO = botIntro("RyanBot");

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

  it("should not introduce RyanBot twice when the message says \"this is RyanBot\" (the first real send, 2026-12-01)", () => {
    const body = "Hi Nate, this is RyanBot, Ryan's new assistant. Yes, Ryan has one now too.";
    expect(composeChatMessage(body, true)).toBe(`🤖 ${body}`);
  });

  it("should recognise the other ways of introducing itself", () => {
    for (const body of ["RyanBot here. Is it ready?", "My name is RyanBot. Is it ready?", "Meet RyanBot, Ryan's assistant.", "It's RyanBot again."]) {
      expect(composeChatMessage(body, true)).toBe(`🤖 ${body}`);
    }
  });

  it("should introduce the assistant by the name chosen in Settings", () => {
    expect(composeChatMessage("Is the fix ready?", true, "Jeeves")).toBe("🤖 Hi, I'm Jeeves, an AI assistant posting for Ryan. Is the fix ready?");
  });

  it("should not introduce a renamed assistant twice when the message already does", () => {
    expect(composeChatMessage("Hi, I'm Mr. Bot (beta). Is the fix ready?", true, "Mr. Bot (beta)")).toBe("🤖 Hi, I'm Mr. Bot (beta). Is the fix ready?");
  });

  it("should still introduce a renamed assistant when the message only names the old one", () => {
    expect(composeChatMessage("Hi, I'm RyanBot. Is the fix ready?", true, "Jeeves")).toBe("🤖 Hi, I'm Jeeves, an AI assistant posting for Ryan. Hi, I'm RyanBot. Is the fix ready?");
  });
});
