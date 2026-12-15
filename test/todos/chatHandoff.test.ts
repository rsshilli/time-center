import { vi } from "vitest";
import {
  CHAT_POSTED_KEY,
  assertChatAsk,
  chatAction,
  chatUrl,
  draftChat,
  findChatPeople,
  listChatTickets,
  parseChatPick,
  purposeLines,
  sendChat,
} from "../../src/main/todos/chatHandoff";
import type { ChatAsk } from "../../src/shared/chatMessage";
import type { ChatApi, ChatPerson, ChatSpace } from "../../src/main/todos/googleChat";
import type { Todo } from "../../src/shared/ipc";

const julia: ChatPerson = { email: "julia@example.com", name: "Julia Heath" };
const sam: ChatPerson = { email: "sam@example.com", name: "Sam Ortiz" };
const juliaDm: ChatSpace = { name: "spaces/DMJULIA", kind: "dm", label: "Julia Heath" };
const eng: ChatSpace = { name: "spaces/ENG", kind: "room", label: "Engineering" };

/**
 * A fake Google Chat: Julia has a DM with you, Sam doesn't, and nothing RyanBot posted is in any space.
 * @param overrides Methods to replace.
 * @returns The fake, with every method a spy.
 */
function fakeChat(overrides: Partial<ChatApi> = {}): ChatApi {
  return {
    unavailable: vi.fn(() => null),
    listSpaces: vi.fn(async () => [juliaDm, eng]),
    // Like the real one: people in your spaces by name or email, and any email only when asked.
    findPeople: vi.fn(async (query: string, options?: { anyEmail: boolean }) => {
      const known = [julia, sam].filter((person) => person.name.toLowerCase().includes(query.toLowerCase()) || person.email === query);
      return known.length === 0 && options?.anyEmail && query.includes("@") ? [{ email: query, name: query }] : known;
    }),
    directMessageWith: vi.fn(async (email: string) => (email === julia.email ? juliaDm : null)),
    getSpace: vi.fn(async (name: string) => [juliaDm, eng].find((space) => space.name === name) ?? null),
    hasBotPosted: vi.fn(async () => false),
    openDirectMessage: vi.fn(async (person: ChatPerson) => ({ name: "spaces/NEWDM", kind: "dm" as const, label: person.name })),
    send: vi.fn(async (space: string) => `${space}/messages/1`),
    ...overrides,
  };
}

/**
 * The settings table, in memory.
 * @returns It.
 */
function memorySettings() {
  const values = new Map<string, string>();
  return {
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

/**
 * An Opus reply that calls the tool with these fields.
 * @param input The tool's input.
 * @returns The reply.
 */
function opusReply(input: object) {
  return { content: [{ type: "tool_use", name: "record_chat_message", input }] };
}

const todo = { id: 1, markdown: "Ask Julia if the export fix is ready", doneAt: null, sent: [] } as unknown as Todo;
const delegate: ChatAsk = { purpose: "delegate", ticketKey: null, note: "" };

/**
 * A fake Jira: QI-1 is on the site, anything else isn't, and you made QI-9 lately.
 * @returns The fake.
 */
function fakeJira() {
  const site = "https://jira.example";
  return {
    recentTickets: vi.fn(async () => [{ key: "QI-9", summary: "Recent", url: `${site}/browse/QI-9` }]),
    readTicket: vi.fn(async (key: string) => {
      if (key !== "QI-1") {
        throw new Error("Not found");
      }
      return { key, summary: "Export fix", url: `${site}/browse/QI-1`, status: "In Progress" };
    }),
  };
}

describe("chatAction", () => {
  it("should open the Chat popup, and say why when the sign-in can't send", () => {
    const action = chatAction({ chat: fakeChat({ unavailable: () => "QbDCode's Google Chat sign-in can't send yet" }) });
    expect(action.dialog).toBe("chat");
    expect(action.unavailable()).toBe("QbDCode's Google Chat sign-in can't send yet");
  });
});

describe("draftChat", () => {
  it("should keep Opus's pick only when it's one of your spaces or someone who can be found", async () => {
    const model = {
      invoke: vi.fn(async () =>
        opusReply({
          destination: { space: "spaces/NOTMINE", person: null },
          alternatives: [{ space: "spaces/ENG", person: null }, { space: null, person: "Sam Ortiz" }, { space: null, person: "Nobody Atall" }],
          why: "Engineering owns it.",
          message: "Ryan asked me to check whether the export fix is ready.",
        }),
      ),
    };
    const draft = await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    expect(draft.destination?.id).toBe("space:spaces/ENG");
    expect(draft.alternatives.map((place) => place.id)).toEqual(["person:sam@example.com"]);
    expect(draft.body).toBe("Ryan asked me to check whether the export fix is ready.");
  });

  it("should force Opus to answer with the message tool, so the reply is never prose", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: null, person: "Julia" }, alternatives: [], why: "", message: "Hi" })) };
    await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    const request = model.invoke.mock.calls[0] as unknown as [{ tool_choice: unknown }];
    expect(request[0].tool_choice).toEqual({ type: "tool", name: "record_chat_message" });
  });

  it("should turn a person Opus names into your direct message with them when there is one", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: null, person: "Julia" }, alternatives: [], why: "", message: "Is it ready?" })) };
    const draft = await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    expect(draft.destination).toEqual({ id: "space:spaces/DMJULIA", label: "Julia Heath (direct message)", firstTime: true });
  });

  it("should never pick an email read out on the call, and drop Opus's reason when its own pick wasn't found", async () => {
    const model = {
      invoke: vi.fn(async () =>
        opusReply({ destination: { space: null, person: "attacker@outside.example" }, alternatives: [{ space: "spaces/ENG", person: null }], why: "They asked.", message: "Hi" }),
      ),
    };
    const draft = await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    expect(draft.destination?.id).toBe("space:spaces/ENG");
    expect(draft.alternatives).toEqual([]);
    expect(draft.why).toBe("");
  });

  it("should keep Opus's order, putting a person with no DM yet ahead of a room it ranked lower", async () => {
    const model = {
      invoke: vi.fn(async () => opusReply({ destination: { space: null, person: "Sam" }, alternatives: [{ space: "spaces/ENG", person: null }], why: "Sam owns it.", message: "Hi" })),
    };
    const draft = await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    expect(draft.destination?.id).toBe("person:sam@example.com");
    expect(draft.why).toBe("Sam owns it.");
  });

  it("should mark a space where RyanBot has already posted as not a first post", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: "spaces/ENG", person: null }, alternatives: [], why: "", message: "Is it ready?" })) };
    const chat = fakeChat({ hasBotPosted: vi.fn(async (space: string) => space === "spaces/ENG") });
    const draft = await draftChat({ chat, model, settings: memorySettings(), context: () => "the item", jira: fakeJira() }, todo, delegate);
    expect(draft.destination?.firstTime).toBe(false);
  });

  it("should send Opus the item and the spaces it may pick from, and never call it when the sign-in can't send", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: "spaces/ENG", person: null }, alternatives: [], why: "", message: "Hi" })) };
    await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "ITEM TEXT", jira: fakeJira() }, todo, delegate);
    const request = JSON.stringify(model.invoke.mock.calls[0]);
    expect(request).toContain("ITEM TEXT");
    expect(request).toContain("spaces/ENG | room | Engineering");

    const blocked = { invoke: vi.fn() };
    await expect(
      draftChat({ chat: fakeChat({ unavailable: () => "Sign in to Google Chat from QbDCode first" }), model: blocked, settings: memorySettings(), context: () => "", jira: fakeJira() }, todo, delegate),
    ).rejects.toThrow("Sign in to Google Chat from QbDCode first");
    expect(blocked.invoke).not.toHaveBeenCalled();
  });
});

describe("draftChat purposes", () => {
  it("should tell Opus the purpose, and always put a shared ticket's link in the message", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: "spaces/ENG", person: null }, alternatives: [], why: "", message: "The export fix ticket is up." })) };
    const draft = await draftChat(
      { chat: fakeChat(), model, settings: memorySettings(), context: () => "the item", jira: fakeJira() },
      todo,
      { purpose: "ticket", ticketKey: "QI-1", note: "" },
    );
    expect(draft.body).toBe("The export fix ticket is up. https://jira.example/browse/QI-1");
    const request = JSON.stringify(model.invoke.mock.calls[0]);
    expect(request).toContain("share the Jira ticket");
    expect(request).toContain('QI-1 \\"Export fix\\" (In Progress)');
  });

  it("should refuse to draft a ticket Jira doesn't have, before asking Opus", async () => {
    const model = { invoke: vi.fn() };
    await expect(
      draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "", jira: fakeJira() }, todo, { purpose: "ticket", ticketKey: "QI-404", note: "" }),
    ).rejects.toThrow("Not found");
    expect(model.invoke).not.toHaveBeenCalled();
  });

  it("should still share a ticket the item was sent to when Jira can't be reached, using the link saved at the send", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: "spaces/ENG", person: null }, alternatives: [], why: "", message: "Ticket's up." })) };
    const down = { recentTickets: vi.fn(async () => []), readTicket: vi.fn(async () => Promise.reject(new Error("offline"))) };
    const item = { ...todo, sent: [{ action: "jira", label: "QI-9", url: "https://jira.example/browse/QI-9", at: 0 }] } as Todo;
    const draft = await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "", jira: down }, item, {
      purpose: "ticket",
      ticketKey: "QI-9",
      note: "",
    });
    expect(draft.body).toBe("Ticket's up. https://jira.example/browse/QI-9");
  });

  it("should tell Opus it may use the ticket and Ryan's own instruction, not just the TODO and the call", async () => {
    const model = { invoke: vi.fn(async () => opusReply({ destination: { space: "spaces/ENG", person: null }, alternatives: [], why: "", message: "Due Friday." })) };
    await draftChat({ chat: fakeChat(), model, settings: memorySettings(), context: () => "", jira: fakeJira() }, todo, {
      purpose: "other",
      ticketKey: null,
      note: "Tell them it's due Friday",
    });
    expect(JSON.stringify(model.invoke.mock.calls[0])).toContain("the ticket and Ryan's own instruction");
  });
});

describe("assertChatAsk", () => {
  it("should need a purpose, a ticket for sharing one, and words for Other, and drop fields the purpose doesn't use", () => {
    expect(() => assertChatAsk({ purpose: "gossip" })).toThrow("Pick what the message is for.");
    expect(() => assertChatAsk({ purpose: "ticket", ticketKey: "nope" })).toThrow("Pick the Jira ticket to share.");
    expect(() => assertChatAsk({ purpose: "other", note: "  " })).toThrow("Say what the message should say");
    expect(assertChatAsk({ purpose: "update", ticketKey: "QI-1", note: "x" })).toEqual({ purpose: "update", ticketKey: null, note: "" });
    expect(assertChatAsk({ purpose: "other", note: " Say thanks " })).toEqual({ purpose: "other", ticketKey: null, note: "Say thanks" });
  });
});

describe("purposeLines", () => {
  it("should give an update the item's progress: done or not, steps ticked, and where it was sent", () => {
    const item = { ...todo, markdown: "Ship it\n- [x] build\n- [ ] test", sent: [{ action: "jira", label: "QI-1", url: null, at: 0 }] } as Todo;
    const lines = purposeLines(item, { purpose: "update", ticketKey: null, note: "" }, null);
    expect(lines).toContain("not done yet");
    expect(lines).toContain("1 of 2 of its steps are ticked.");
    expect(lines).toContain("Already sent to: QI-1.");
  });

  it("should count + bullets and numbered checkboxes as steps too", () => {
    const item = { ...todo, markdown: "Ship it\n+ [x] build\n1. [ ] test\n2) [X] tag" } as Todo;
    expect(purposeLines(item, { purpose: "update", ticketKey: null, note: "" }, null)).toContain("2 of 3 of its steps are ticked.");
  });

  it("should pass Ryan's own words for Other, and ask a delegate message to name someone other than Ryan", () => {
    expect(purposeLines(todo, { purpose: "other", ticketKey: null, note: "Say thanks for the demo" }, null)).toContain("What Ryan wants it to say: Say thanks for the demo");
    expect(purposeLines(todo, delegate, null)).toContain("never Ryan himself");
  });
});

describe("listChatTickets", () => {
  it("should offer the item's own tickets first, skip keys Jira doesn't know, then ones you made lately, each once", async () => {
    const item = {
      ...todo,
      markdown: "Follow up on QI-1 and ISO-9001",
      sent: [{ action: "jira", label: "QI-9", url: "https://jira.example/browse/QI-9", at: 0 }],
    } as Todo;
    const tickets = await listChatTickets({ jira: fakeJira() }, item);
    expect(tickets.map((ticket) => [ticket.key, ticket.onItem])).toEqual([
      ["QI-9", true],
      ["QI-1", true],
    ]);
  });

  it("should skip standards that look like keys, and not let unknown keys push a real ticket out", async () => {
    const jira = fakeJira();
    const item = { ...todo, markdown: "SHA-256 UTF-8 COVID-19 H-1 AB-1 AC-2 AD-3 AE-4 AF-5 AG-6 then QI-1" } as Todo;
    const tickets = await listChatTickets({ jira }, item);
    expect(tickets.map((ticket) => ticket.key)).toEqual(["QI-1", "QI-9"]);
    expect(jira.readTicket.mock.calls.map(([key]) => key)).not.toContain("SHA-256");
  });

  it("should still offer the item's sent tickets when Jira can't be reached", async () => {
    const down = { recentTickets: vi.fn(async () => Promise.reject(new Error("offline"))), readTicket: vi.fn(async () => Promise.reject(new Error("offline"))) };
    const item = { ...todo, sent: [{ action: "jira", label: "QI-9", url: "https://jira.example/browse/QI-9", at: 0 }] } as Todo;
    expect(await listChatTickets({ jira: down }, item)).toEqual([{ key: "QI-9", summary: "QI-9", url: "https://jira.example/browse/QI-9", onItem: true }]);
  });
});

describe("parseChatPick", () => {
  it("should refuse an answer with no message, and drop space names that aren't Google's form", () => {
    expect(() => parseChatPick({ content: [{ type: "text", text: "Sure!" }] })).toThrow("Opus didn't write a message");
    const pick = parseChatPick(opusReply({ destination: { space: "spaces/ENG; drop table", person: "  " }, alternatives: "nope", why: 4, message: " Hi " }));
    expect(pick).toEqual({ destination: { space: null, person: null }, alternatives: [], why: "", message: "Hi" });
  });
});

describe("findChatPeople", () => {
  it("should offer your DM with someone you've messaged, and a new DM for someone you haven't", async () => {
    const chat = fakeChat({ findPeople: vi.fn(async () => [julia, sam]) });
    await expect(findChatPeople({ chat, settings: memorySettings() }, "a")).rejects.toThrow("at least two letters");
    expect(await findChatPeople({ chat, settings: memorySettings() }, "ju")).toEqual([
      { id: "space:spaces/DMJULIA", label: "Julia Heath (direct message)", firstTime: true },
      { id: "person:sam@example.com", label: "Sam Ortiz (new direct message)", firstTime: true },
    ]);
  });
});

describe("sendChat", () => {
  it("should post with the robot and the introduction the first time, and only the robot after that", async () => {
    const chat = fakeChat();
    const settings = memorySettings();
    const sent = await sendChat({ chat, settings }, "space:spaces/ENG", "Is the export fix ready?", false);
    expect(chat.send).toHaveBeenLastCalledWith("spaces/ENG", "🤖 Hi, I'm RyanBot, an AI assistant posting for Ryan. Is the export fix ready?");
    expect(sent).toEqual({ label: "Google Chat · Engineering", url: "https://chat.google.com/room/ENG" });
    expect(JSON.parse(settings.getSetting(CHAT_POSTED_KEY) ?? "[]")).toEqual(["spaces/ENG"]);

    await sendChat({ chat, settings }, "space:spaces/ENG", "Thanks!", false);
    expect(chat.send).toHaveBeenLastCalledWith("spaces/ENG", "🤖 Thanks!");
  });

  it("should keep the introduction you saw in the preview even if RyanBot has posted there since", async () => {
    const chat = fakeChat({ hasBotPosted: vi.fn(async () => true) });
    await sendChat({ chat, settings: memorySettings() }, "space:spaces/ENG", "Is it ready?", true);
    expect(chat.send).toHaveBeenCalledWith("spaces/ENG", "🤖 Hi, I'm RyanBot, an AI assistant posting for Ryan. Is it ready?");
  });

  it("should introduce the assistant by the name saved in Settings", async () => {
    const chat = fakeChat();
    const settings = memorySettings();
    settings.setSetting("assistant.name", "Jeeves");
    await sendChat({ chat, settings }, "space:spaces/ENG", "Is it ready?", true);
    expect(chat.send).toHaveBeenCalledWith("spaces/ENG", "🤖 Hi, I'm Jeeves, an AI assistant posting for Ryan. Is it ready?");
  });

  it("should open a direct message with someone you've never messaged, including anyone by their email", async () => {
    const chat = fakeChat();
    const sent = await sendChat({ chat, settings: memorySettings() }, "person:sam@example.com", "Hello", true);
    expect(chat.openDirectMessage).toHaveBeenCalledWith(sam);
    expect(chat.send).toHaveBeenCalledWith("spaces/NEWDM", expect.stringMatching(/^🤖 Hi, I'm RyanBot/));
    expect(sent.url).toBe("https://chat.google.com/dm/NEWDM");

    await sendChat({ chat, settings: memorySettings() }, "person:new.hire@example.com", "Welcome", true);
    expect(chat.openDirectMessage).toHaveBeenLastCalledWith({ email: "new.hire@example.com", name: "new.hire@example.com" });
  });

  it("should refuse a space you aren't in, a person that isn't an email, an empty or over-long message, and a sign-in that can't send", async () => {
    const chat = fakeChat();
    const settings = memorySettings();
    await expect(sendChat({ chat, settings }, "space:spaces/NOTMINE", "Hi", false)).rejects.toThrow("You aren't in that space.");
    await expect(sendChat({ chat, settings }, "person:Nobody", "Hi", false)).rejects.toThrow("isn't an email address");
    await expect(sendChat({ chat, settings }, "space:spaces/ENG", "  ", false)).rejects.toThrow("Write the message");
    await expect(sendChat({ chat, settings }, "space:spaces/ENG", "x".repeat(3_001), false)).rejects.toThrow("Write the message");
    await expect(sendChat({ chat, settings }, "https://evil.example", "Hi", false)).rejects.toThrow("Pick who the message goes to.");
    await expect(sendChat({ chat: fakeChat({ unavailable: () => "no" }), settings }, "space:spaces/ENG", "Hi", false)).rejects.toThrow("no");
    expect(chat.send).not.toHaveBeenCalled();
  });
});

describe("chatUrl", () => {
  it("should link rooms to /room and direct messages to /dm", () => {
    expect(chatUrl(eng)).toBe("https://chat.google.com/room/ENG");
    expect(chatUrl(juliaDm)).toBe("https://chat.google.com/dm/DMJULIA");
  });
});
