/** How many pixels per point the copied picture has, so it stays sharp pasted into a doc or a Retina screen. */
const PICTURE_SCALE = 2;

/** The brand off-white the diagram is drawn on (diagramTheme's BRAND.offWhite), so a pasted copy isn't see-through. */
const PICTURE_BACKGROUND = "#F9F8FF";

/**
 * Puts a drawn diagram on the clipboard as a PNG picture, so it pastes into Slides, Docs or a chat as an image.
 * @param svg The diagram as drawn in the chat.
 */
export async function copyDiagramPicture(svg: SVGSVGElement): Promise<void> {
  // The promise goes straight into ClipboardItem so the copy stays tied to the click while the picture is made.
  await navigator.clipboard.write([new ClipboardItem({ "image/png": diagramPng(svg) })]);
}

/**
 * Draws the diagram onto a canvas and returns it as a PNG.
 * @param svg The diagram as drawn in the chat.
 * @returns The PNG.
 */
export async function diagramPng(svg: SVGSVGElement): Promise<Blob> {
  const { width, height } = diagramSize(svg);
  const image = await loadSvgImage(svg, width, height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * PICTURE_SCALE);
  canvas.height = Math.ceil(height * PICTURE_SCALE);
  const context = canvas.getContext("2d");
  if (context === null) {
    throw new Error("No drawing surface for the picture.");
  }
  context.fillStyle = PICTURE_BACKGROUND;
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob === null ? reject(new Error("Couldn't make the picture.")) : resolve(blob)), "image/png");
  });
}

/**
 * The diagram's natural size: its viewBox, which is what Mermaid lays it out in, else its size on screen.
 * @param svg The diagram.
 * @returns Its width and height in points.
 */
export function diagramSize(svg: SVGSVGElement): { width: number; height: number } {
  const box = svg.viewBox?.baseVal;
  if (box && box.width > 0 && box.height > 0) {
    return { width: box.width, height: box.height };
  }
  const shown = svg.getBoundingClientRect();
  return { width: Math.max(1, shown.width), height: Math.max(1, shown.height) };
}

/**
 * Loads a copy of the diagram as an image, at a fixed size (Mermaid's own SVG says width 100%, which an image can't
 * use).
 * @param svg The diagram.
 * @param width Its width in points.
 * @param height Its height in points.
 * @returns The loaded image.
 */
function loadSvgImage(svg: SVGSVGElement, width: number, height: number): Promise<HTMLImageElement> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(width));
  copy.setAttribute("height", String(height));
  copy.style.maxWidth = "none";
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Couldn't read the diagram as a picture."));
    image.src = svgDataUrl(copy);
  });
}

/**
 * The SVG as a data: address. Not a blob: one: Chrome marks a canvas that drew a blob: SVG holding foreignObject
 * (Mermaid's box labels) as tainted and refuses to export it, while the same SVG from a data: address exports
 * (probed 12/11 in Chrome under the app's CSP: blob → SecurityError "Tainted canvases", data → PNG).
 * @param svg The SVG.
 * @returns Its data: address.
 */
export function svgDataUrl(svg: SVGSVGElement): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(svg))}`;
}
