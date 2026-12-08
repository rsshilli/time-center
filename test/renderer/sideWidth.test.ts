import { describe, expect, it } from "vitest";
import { DIVIDER_ROOM, MIN_CHAT_WIDTH, MIN_SIDE_WIDTH, clampSideWidth, readSideWidth } from "../../src/renderer/sideWidth";

describe("clampSideWidth", () => {
  it("should keep a width that fits", () => {
    expect(clampSideWidth(400, 1600)).toBe(400);
  });

  it("should never go narrower than the smallest list width", () => {
    expect(clampSideWidth(20, 1600)).toBe(MIN_SIDE_WIDTH);
  });

  it("should leave room for the chat beside a wide list", () => {
    expect(clampSideWidth(1500, 1600)).toBe(1600 - MIN_CHAT_WIDTH - DIVIDER_ROOM);
  });

  it("should still keep the smallest list width in a tiny window", () => {
    expect(clampSideWidth(300, 400)).toBe(MIN_SIDE_WIDTH);
  });

  it("should round to whole pixels", () => {
    expect(clampSideWidth(300.6, 1600)).toBe(301);
  });
});

describe("readSideWidth", () => {
  it("should read a saved width", () => {
    expect(readSideWidth("420")).toBe(420);
  });

  it("should return null when nothing was saved", () => {
    expect(readSideWidth(null)).toBeNull();
  });

  it("should return null for a saved value that is not a usable width", () => {
    expect(readSideWidth("wide")).toBeNull();
    expect(readSideWidth("")).toBeNull();
    expect(readSideWidth("12")).toBeNull();
    expect(readSideWidth("Infinity")).toBeNull();
  });
});
