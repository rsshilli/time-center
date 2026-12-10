import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CalendarStore } from "../../src/main/calendar/CalendarStore";
import type { CalendarEvent } from "../../src/main/calendar/meetingLinks";
import { Store } from "../../src/main/store/Store";

const NOW = Date.parse("2026-12-10T14:00:00Z");

/**
 * A meeting with the given attendees.
 * @param eventId Its id.
 * @param attendees Who is invited.
 * @returns The meeting.
 */
const meeting = (eventId: string, attendees: CalendarEvent["attendees"]): CalendarEvent => ({
  eventId,
  title: "Sync",
  start: NOW,
  end: NOW + 30 * 60_000,
  response: "accepted",
  provider: null,
  joinUrl: null,
  seriesId: eventId,
  attendees,
});

describe("CalendarStore", () => {
  let store: Store;
  let calendar: CalendarStore;

  beforeEach(() => {
    store = new Store(":memory:");
    calendar = new CalendarStore(store.db);
  });

  afterEach(() => store.close());

  describe("attendeeNames", () => {
    it("should list each attendee's name once, and the words of the email when Google has no name", () => {
      calendar.replaceEvents(NOW - 1, NOW + 1, [
        meeting("a", [
          { email: "sarah.jenkins@example.com", name: "Sarah Jenkins" },
          { email: "tom_ruiz2@example.com", name: null },
        ]),
        meeting("b", [{ email: "sarah.jenkins@example.com", name: "Sarah Jenkins" }]),
      ], NOW);
      expect(calendar.attendeeNames().sort()).toEqual(["Sarah Jenkins", "sarah jenkins", "tom ruiz"]);
    });

    it("should give nothing when no meeting has attendees", () => {
      calendar.replaceEvents(NOW - 1, NOW + 1, [meeting("a", [])], NOW);
      expect(calendar.attendeeNames()).toEqual([]);
    });
  });
});
