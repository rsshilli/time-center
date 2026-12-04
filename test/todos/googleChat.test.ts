import { vi } from "vitest";
import { CHAT_SCOPES, CHAT_SEND_SCOPE, type ChatLogin, GoogleChat } from "../../src/main/todos/googleChat";

const login: ChatLogin = {
  client_id: "id",
  client_secret: "secret",
  refresh_token: "refresh",
  email: "ryan@example.com",
  scope: `openid ${CHAT_SCOPES.join(" ")}`,
  user_id: "users/111",
};

/**
 * A fake Google: the token endpoint, then each address's JSON from `routes` (404 for anything else).
 * @param routes Address fragment → reply body.
 * @returns The fetch spy.
 */
function fakeFetch(routes: Record<string, unknown>) {
  return vi.fn(async (url: string | URL | Request) => {
    const address = String(url);
    if (address.startsWith("https://oauth2.googleapis.com/token")) {
      return new Response(JSON.stringify({ access_token: "token", expires_in: 3600 }));
    }
    const match = Object.keys(routes).find((fragment) => address.includes(fragment));
    return match ? new Response(JSON.stringify(routes[match])) : new Response(JSON.stringify({ error: { message: "Not found" } }), { status: 404 });
  });
}

describe("GoogleChat", () => {
  it("should say it can't send until the sign-in has send permission", () => {
    const now = () => 0;
    expect(new GoogleChat({ readLogin: () => null, fetch: fakeFetch({}), now }).unavailable()).toBe("Sign in to Google Chat from QbDCode first");
    expect(new GoogleChat({ readLogin: () => ({ ...login, scope: "openid" }), fetch: fakeFetch({}), now }).unavailable()).toMatch(/can't send yet/);
    // Send alone isn't enough: drafting reads spaces and members, and a new DM needs chat.spaces.create.
    expect(new GoogleChat({ readLogin: () => ({ ...login, scope: CHAT_SEND_SCOPE }), fetch: fakeFetch({}), now }).unavailable()).toMatch(/can't send yet/);
    expect(new GoogleChat({ readLogin: () => login, fetch: fakeFetch({}), now }).unavailable()).toBeNull();
  });

  it("should count only robot messages you sent as RyanBot having posted", async () => {
    const someoneElse = fakeFetch({ "/messages": { messages: [{ text: "🤖 deploy bot", sender: { name: "users/999" } }, { text: "hi", sender: { name: "users/111" } }] } });
    expect(await new GoogleChat({ readLogin: () => login, fetch: someoneElse, now: () => 0 }).hasBotPosted("spaces/A")).toBe(false);
    const mine = fakeFetch({ "/messages": { messages: [{ text: "🤖 Hi, I'm RyanBot", sender: { name: "users/111" } }] } });
    expect(await new GoogleChat({ readLogin: () => login, fetch: mine, now: () => 0 }).hasBotPosted("spaces/A")).toBe(true);
    // A sign-in from before user_id can't tell RyanBot from another 🤖 bot, so it leaves the call to the local record.
    expect(await new GoogleChat({ readLogin: () => ({ ...login, user_id: "" }), fetch: mine, now: () => 0 }).hasBotPosted("spaces/A")).toBe(false);
  });

  it("should read a space's messages oldest first, naming each sender and you, since the time asked", async () => {
    const fetch = fakeFetch({
      "/messages?": {
        messages: [
          { createTime: "2026-12-03T15:05:00Z", text: "Sounds good", sender: { name: "users/111" }, thread: { name: "spaces/A/threads/t1" } },
          { createTime: "2026-12-03T15:00:00Z", text: "Can you review the doc?", sender: { name: "users/222" }, attachment: [{ contentName: "levels.pdf" }] },
        ],
      },
      "/members?": { memberships: [{ member: { name: "users/222", displayName: "Nate Mason" } }, { member: { name: "users/111", displayName: "Ryan" } }] },
    });
    const chat = new GoogleChat({ readLogin: () => login, fetch, now: () => 0 });

    const messages = await chat.readMessages("spaces/A", Date.parse("2026-12-01T00:00:00Z"), 50);

    expect(messages).toEqual([
      { at: Date.parse("2026-12-03T15:00:00Z"), sender: "Nate Mason", text: "Can you review the doc? [attached levels.pdf]", thread: null },
      { at: Date.parse("2026-12-03T15:05:00Z"), sender: "Ryan (you)", text: "Sounds good", thread: "spaces/A/threads/t1" },
    ]);
    const asked = new URL(String(fetch.mock.calls.find(([url]) => String(url).includes("/messages?"))![0]));
    expect(asked.searchParams.get("filter")).toBe('createTime > "2026-12-01T00:00:00.000Z"');
    expect(asked.searchParams.get("orderBy")).toBe("createTime desc");
    expect(asked.searchParams.get("pageSize")).toBe("50");
    await expect(chat.readMessages("spaces/A/../x", 0, 5)).rejects.toThrow(/isn't a Google Chat space/);
  });

  it("should refresh the token once and retry when Google says it's no longer valid", async () => {
    let calls = 0;
    const fetch = vi.fn(async (url: string | URL | Request) => {
      if (String(url).includes("oauth2")) {
        return new Response(JSON.stringify({ access_token: `token${calls}`, expires_in: 3600 }));
      }
      calls += 1;
      return calls === 1 ? new Response("{}", { status: 401 }) : new Response(JSON.stringify({ messages: [] }));
    });
    expect(await new GoogleChat({ readLogin: () => login, fetch, now: () => 0 }).hasBotPosted("spaces/A")).toBe(false);
    expect(fetch.mock.calls.filter(([url]) => String(url).includes("oauth2"))).toHaveLength(2);
  });

  it("should name direct messages for the other person and find people from your spaces' members", async () => {
    const fetch = fakeFetch({
      "/spaces/DM/members": { memberships: [{ member: { type: "HUMAN", displayName: "Ryan", email: "ryan@example.com" } }, { member: { type: "HUMAN", displayName: "Julia Heath", email: "julia@example.com" } }] },
      "/spaces/ROOM/members": { memberships: [{ member: { type: "BOT", displayName: "Jira", email: "bot@example.com" } }] },
      "/v1/spaces?": {
        spaces: [
          { name: "spaces/ROOM", spaceType: "SPACE", displayName: "Engineering", lastActiveTime: "2026-11-01T00:00:00Z" },
          { name: "spaces/DM", spaceType: "DIRECT_MESSAGE", lastActiveTime: "2026-11-20T00:00:00Z" },
        ],
      },
    });
    const chat = new GoogleChat({ readLogin: () => login, fetch, now: () => 0 });
    expect(await chat.listSpaces()).toEqual([
      { name: "spaces/DM", kind: "dm", label: "Julia Heath" },
      { name: "spaces/ROOM", kind: "room", label: "Engineering" },
    ]);
    expect(await chat.findPeople("julia h")).toEqual([{ email: "julia@example.com", name: "Julia Heath" }]);
    expect(await chat.findPeople("ryan")).toEqual([]);
    expect(await chat.findPeople("julia@example.com")).toEqual([{ email: "julia@example.com", name: "Julia Heath" }]);
    expect(await chat.findPeople("new.person@example.com")).toEqual([]);
    expect(await chat.findPeople("new.person@example.com", { anyEmail: true })).toEqual([{ email: "new.person@example.com", name: "new.person@example.com" }]);
  });

  it("should treat a missing direct message as none, and refuse a send Google didn't confirm", async () => {
    const chat = new GoogleChat({ readLogin: () => login, fetch: fakeFetch({ "/spaces/A/messages": {} }), now: () => 0 });
    expect(await chat.directMessageWith("julia@example.com")).toBeNull();
    await expect(chat.send("spaces/A", "🤖 hi")).rejects.toThrow("didn't confirm");
  });

  it("should refresh the access token once and reuse it until it nearly expires", async () => {
    const fetch = fakeFetch({ "/messages": { messages: [] } });
    let now = 0;
    const chat = new GoogleChat({ readLogin: () => login, fetch, now: () => now });
    await chat.hasBotPosted("spaces/A");
    await chat.hasBotPosted("spaces/A");
    const refreshes = () => fetch.mock.calls.filter(([url]) => String(url).includes("oauth2")).length;
    expect(refreshes()).toBe(1);
    now = 3_600_000;
    await chat.hasBotPosted("spaces/A");
    expect(refreshes()).toBe(2);
  });
});
