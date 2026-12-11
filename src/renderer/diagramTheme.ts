/**
 * QbDVision's 2026 brand colours, from the Marketing presentation template (via the qbdvision-business-guide skill's
 * visual-style.md): six brand colours plus two supporting tints, and no others.
 */
export const BRAND = {
  burgundy: "#5C1E30",
  blue: "#4A75F9",
  lavender: "#C8ABFF",
  lime: "#C9FF8F",
  cream: "#F3EAD4",
  offWhite: "#F9F8FF",
  mauve: "#9D7883",
  paleLavender: "#DECDFF",
  white: "#FFFFFF",
} as const;

/** The brand's body font, falling back to the Mac's when Instrument Sans isn't installed. */
export const BRAND_FONT = '"Instrument Sans", -apple-system, BlinkMacSystemFont, sans-serif';

/**
 * Mermaid's "base" theme set to the brand: burgundy lines and text on an off-white page, pale lavender boxes,
 * cream and blue for second and third kinds of box, lime only as a highlight. Text is burgundy on every light
 * colour and white only on burgundy or blue, as the brand's contrast rule asks.
 */
export const BRAND_DIAGRAM_THEME: Record<string, string> = {
  fontFamily: BRAND_FONT,
  background: BRAND.offWhite,
  textColor: BRAND.burgundy,
  titleColor: BRAND.burgundy,
  lineColor: BRAND.burgundy,

  // Flowcharts, state and class diagrams.
  primaryColor: BRAND.paleLavender,
  primaryTextColor: BRAND.burgundy,
  primaryBorderColor: BRAND.burgundy,
  mainBkg: BRAND.paleLavender,
  nodeBorder: BRAND.burgundy,
  nodeTextColor: BRAND.burgundy,
  secondaryColor: BRAND.cream,
  secondaryTextColor: BRAND.burgundy,
  secondaryBorderColor: BRAND.burgundy,
  tertiaryColor: BRAND.white,
  tertiaryTextColor: BRAND.burgundy,
  tertiaryBorderColor: BRAND.mauve,
  clusterBkg: BRAND.cream,
  clusterBorder: BRAND.mauve,
  edgeLabelBackground: BRAND.offWhite,

  // Notes: the highlight colour.
  noteBkgColor: BRAND.lime,
  noteTextColor: BRAND.burgundy,
  noteBorderColor: BRAND.burgundy,

  // Sequence diagrams.
  actorBkg: BRAND.burgundy,
  actorBorder: BRAND.burgundy,
  actorTextColor: BRAND.white,
  actorLineColor: BRAND.mauve,
  signalColor: BRAND.burgundy,
  signalTextColor: BRAND.burgundy,
  labelBoxBkgColor: BRAND.lavender,
  labelBoxBorderColor: BRAND.burgundy,
  labelTextColor: BRAND.burgundy,
  loopTextColor: BRAND.burgundy,
  activationBkgColor: BRAND.lavender,
  activationBorderColor: BRAND.burgundy,
  sequenceNumberColor: BRAND.white,

  // Gantt charts.
  sectionBkgColor: BRAND.cream,
  altSectionBkgColor: BRAND.offWhite,
  taskBkgColor: BRAND.blue,
  taskBorderColor: BRAND.burgundy,
  taskTextColor: BRAND.white,
  taskTextOutsideColor: BRAND.burgundy,
  activeTaskBkgColor: BRAND.lavender,
  activeTaskBorderColor: BRAND.burgundy,
  doneTaskBkgColor: BRAND.mauve,
  doneTaskBorderColor: BRAND.burgundy,
  critBkgColor: BRAND.lime,
  critBorderColor: BRAND.burgundy,
  todayLineColor: BRAND.blue,
  gridColor: BRAND.paleLavender,

  // Pie slices and other series, in the brand's chart order.
  pie1: BRAND.burgundy,
  pie2: BRAND.blue,
  pie3: BRAND.lavender,
  pie4: BRAND.mauve,
  pie5: BRAND.lime,
  pie6: BRAND.cream,
  pie7: BRAND.paleLavender,
  pieTitleTextColor: BRAND.burgundy,
  pieSectionTextColor: BRAND.white,
  pieLegendTextColor: BRAND.burgundy,
  pieStrokeColor: BRAND.offWhite,
  pieOuterStrokeColor: BRAND.burgundy,
};
