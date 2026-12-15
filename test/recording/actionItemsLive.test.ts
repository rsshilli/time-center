import { copyFileSync, mkdtempSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { ClaudeCode } from "../../src/main/calendar/ClaudeCode";
import { buildRequest, latestTurns, MAX_TRANSCRIPT_CHARS, readItems } from "../../src/main/recording/actionItems";
import { RecordingStore } from "../../src/main/recording/RecordingStore";
import { callSpeakers } from "../../src/main/speakers/speakerIpc";
import { SpeakerStore } from "../../src/main/speakers/SpeakerStore";
import { groupTurns } from "../../src/shared/transcript";

/**
 * Scans a real recorded call with the real Sonnet, reading a copy of the app's database so nothing is written. It
 * costs a real call, so it runs only with RYANBOT_LIVE=1; LIVE_RECORDING picks the call (default: the 12/11
 * Ryan / Nate call, where three things to do were said near the end and the scan used to fail).
 */
describe.skipIf(process.env.RYANBOT_LIVE !== "1")("readItems with the real Sonnet", () => {
  it("should get a list of action items back from a real call's transcript", async () => {
    const copy = join(mkdtempSync(join(tmpdir(), "tc-live-")), "time-center.db");
    copyFileSync(join(homedir(), "Library/Application Support/Time Center/time-center.db"), copy);
    const db = new DatabaseSync(copy, { readOnly: true });
    const recordingId = Number(process.env.LIVE_RECORDING ?? 220);
    const speakers = callSpeakers(new SpeakerStore(db), recordingId);
    const turns = latestTurns(groupTurns(new RecordingStore(db).listLines(recordingId), speakers), MAX_TRANSCRIPT_CHARS);
    const request = buildRequest(turns, [], speakers);
    console.log("LAST TURNS:", JSON.stringify(request).match(/\[\d+\] [^\[]{0,120}/g)?.slice(-12));
    const items = readItems(await new ClaudeCode("sonnet").invoke(request), turns);
    console.log("ITEMS:", items.map((item) => item.text));
    expect(items.length).toBeGreaterThan(0);
  }, 300_000);
});
