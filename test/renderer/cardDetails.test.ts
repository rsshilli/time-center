import { describe, expect, it } from "vitest";
import { cardFields } from "../../src/renderer/cardDetails";

describe("cardFields", () => {
  it("should lay out the calendar card from Ryan's screenshot as a form, not JSON", () => {
    const text = JSON.stringify(
      {
        summary: "Ryan / Nate: AI knowledge docs jam",
        startTime: "2026-12-10T16:00:00",
        endTime: "2026-12-10T17:00:00",
        attendees: [{ email: "nate@example.com" }],
        addGoogleMeetUrl: true,
        description: 'Jam on the AI materials: Ryan\'s "Hierarchy" deck.<br><br>Nate\'s deck: <a href="https://docs.google.com/presentation/d/abc">Working With AI</a>',
      },
      null,
      2,
    );
    const fields = cardFields(text);
    expect(fields?.map((field) => field.label)).toEqual(["Title", "When", "Guests", "Google Meet link", "Description"]);
    expect(fields?.[0].value).toEqual({ kind: "text", text: "Ryan / Nate: AI knowledge docs jam" });
    expect(fields?.[1].value).toMatchObject({ kind: "text", text: expect.stringMatching(/^Thu, Dec 10(, 2026)? · 4:00 – 5:00 PM$/) });
    expect(fields?.[2].value).toEqual({ kind: "chips", items: ["nate@example.com"] });
    expect(fields?.[3].value).toEqual({ kind: "text", text: "Yes" });
    expect(fields?.[4].value).toEqual({
      kind: "text",
      text: 'Jam on the AI materials: Ryan\'s "Hierarchy" deck.\n\nNate\'s deck: [Working With AI](https://docs.google.com/presentation/d/abc)',
    });
  });

  it("should read Google's { dateTime } objects, nested groups and plain keys, and leave out empty values", () => {
    const fields = cardFields(
      JSON.stringify({
        calendarId: "primary",
        start: { dateTime: "2026-12-10T09:30:00", timeZone: "America/Chicago" },
        end: { dateTime: "2026-12-11T10:00:00", timeZone: "America/Chicago" },
        reminders: { useDefault: false },
        maxResults: 10,
        pageToken: "",
        attendees: [],
        notes: null,
      }),
    );
    expect(fields?.map((field) => field.label)).toEqual(["Calendar", "When", "Reminders", "Max results"]);
    expect(fields?.[1].value).toMatchObject({ text: expect.stringMatching(/^Thu, Dec 10.* · 9:30 AM – Fri, Dec 11.* · 10:00 AM$/) });
    expect(fields?.[2].value).toEqual({ kind: "fields", fields: [{ label: "Use default", value: { kind: "text", text: "No" } }] });
  });

  it("should keep a list of rich items as numbered groups and name chips with a display name", () => {
    const fields = cardFields(JSON.stringify({ to: [{ displayName: "Jane Doe", email: "jane@example.com" }], items: [{ id: 1, title: "A" }] }));
    expect(fields?.[0].value).toEqual({ kind: "chips", items: ["Jane Doe <jane@example.com>"] });
    expect(fields?.[1]).toEqual({
      label: "Items",
      value: { kind: "fields", fields: [{ label: "1", value: { kind: "fields", fields: [{ label: "Id", value: { kind: "text", text: "1" } }, { label: "Title", value: { kind: "text", text: "A" } }] } }] },
    });
  });

  it("should leave a command, a diff, cut-off JSON or an empty object as code", () => {
    expect(cardFields("ls -la ~/Downloads")).toBeNull();
    expect(cardFields('{\n  "summary": "cut off…')).toBeNull();
    expect(cardFields("[1, 2]")).toBeNull();
    expect(cardFields("{}")).toBeNull();
  });
});
