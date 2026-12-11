import { BRAND, BRAND_DIAGRAM_THEME } from "../../src/renderer/diagramTheme";

/** The 2026 palette as the qbdvision-business-guide skill's visual-style.md lists it: six colours and two tints. */
const BRAND_GUIDE = ["#5C1E30", "#4A75F9", "#C8ABFF", "#C9FF8F", "#F3EAD4", "#F9F8FF", "#9D7883", "#DECDFF", "#FFFFFF"];

describe("BRAND_DIAGRAM_THEME", () => {
  it("should use only colours from the QbDVision brand guide", () => {
    const colours = Object.entries(BRAND_DIAGRAM_THEME)
      .filter(([key]) => key !== "fontFamily")
      .map(([, value]) => value.toUpperCase());

    expect(colours.filter((colour) => !BRAND_GUIDE.includes(colour))).toEqual([]);
  });

  it("should put burgundy text on light boxes and white text only on burgundy or blue", () => {
    expect(BRAND_DIAGRAM_THEME.primaryTextColor).toBe(BRAND.burgundy);
    expect(BRAND_DIAGRAM_THEME.noteTextColor).toBe(BRAND.burgundy);
    expect(BRAND_DIAGRAM_THEME.actorBkg).toBe(BRAND.burgundy);
    expect(BRAND_DIAGRAM_THEME.actorTextColor).toBe(BRAND.white);
    expect(BRAND_DIAGRAM_THEME.taskBkgColor).toBe(BRAND.blue);
    expect(BRAND_DIAGRAM_THEME.taskTextColor).toBe(BRAND.white);
  });

  it("should draw on the brand's off-white page with burgundy lines", () => {
    expect(BRAND_DIAGRAM_THEME.background).toBe("#F9F8FF");
    expect(BRAND_DIAGRAM_THEME.lineColor).toBe("#5C1E30");
  });
});
