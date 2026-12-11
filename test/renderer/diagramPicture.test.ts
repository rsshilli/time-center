// @vitest-environment jsdom
import { svgDataUrl } from "../../src/renderer/diagramPicture";

describe("svgDataUrl", () => {
  it("should give a data: address, since a blob: SVG with foreignObject labels taints the canvas in Chrome", () => {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.innerHTML = '<foreignObject width="80" height="20"><div xmlns="http://www.w3.org/1999/xhtml">Record #1 &amp; more</div></foreignObject>';

    const url = svgDataUrl(svg);

    expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
    expect(decodeURIComponent(url.slice(url.indexOf(",") + 1))).toContain("Record #1 &amp; more");
    // A raw "#" would end the address early and cut the picture off at the first label holding one.
    expect(url).not.toContain("#");
  });
});
