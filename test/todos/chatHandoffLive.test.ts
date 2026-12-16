import { describe, expect, it } from "vitest";
import { ClaudeCode } from "../../src/main/calendar/ClaudeCode";
import { chatRequest, parseChatPick } from "../../src/main/todos/chatHandoff";
import type { ChatSpace } from "../../src/main/todos/googleChat";

/**
 * Drafts a Chat message with the real Opus, for made-up people. It has no way to send one. It costs a real call, so it
 * runs only with RYANBOT_LIVE=1.
 */
describe.skipIf(process.env.RYANBOT_LIVE !== "1")("chatRequest with the real Opus", () => {
  it("should get back a message and the direct message of the person the TODO is about", async () => {
    const spaces: ChatSpace[] = [
      { name: "spaces/ENG", kind: "room", label: "Engineering" },
      { name: "spaces/DMJULIA", kind: "dm", label: "Julia Heath" },
    ];
    const context = "The TODO, from Ryan's Time Center list:\n\nAsk Julia Heath for feedback on the onboarding slides\n\nWrite it as a request to the person who should do it.";
    const pick = parseChatPick(await new ClaudeCode("opus").invoke(chatRequest(context, spaces)));
    console.log("DRAFT:", pick);

    expect(pick.destination.space).toBe("spaces/DMJULIA");
    expect(pick.message).toMatch(/slides/i);
  }, 180_000);
});
