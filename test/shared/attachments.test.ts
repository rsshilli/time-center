import {
  ATTACH_ACCEPT,
  MAX_ATTACHMENTS,
  MAX_IMAGE_SIDE,
  MAX_TEXT_BYTES,
  assertNewAttachments,
  attachmentKind,
  attachmentProblem,
  fittedSize,
  imagePixels,
  mediaTypeOf,
} from "../../src/shared/attachments";

describe("mediaTypeOf", () => {
  it("should keep a given type and work one out from the ending when none was given", () => {
    expect(mediaTypeOf("a.png", "image/webp")).toBe("image/webp");
    expect(mediaTypeOf("Shot.PNG", "")).toBe("image/png");
    expect(mediaTypeOf("scan.jpeg", "")).toBe("image/jpeg");
    expect(mediaTypeOf("doc.pdf", "")).toBe("application/pdf");
    expect(mediaTypeOf("notes.md", "")).toBe("");
  });
});

describe("imagePixels", () => {
  it("should read a PNG's size from its header", () => {
    const png = new Uint8Array(24);
    const view = new DataView(png.buffer);
    view.setUint32(16, 50_000);
    view.setUint32(20, 40_000);
    expect(imagePixels(png, "image/png")).toBe(2_000_000_000);
  });

  it("should find a JPEG's size past the segments before its frame header", () => {
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x01, 0x00, 0x02, 0x00, 0x03]);
    expect(imagePixels(jpeg, "image/jpeg")).toBe(256 * 512);
  });

  it("should give null for a header it can't read or a type it doesn't read", () => {
    expect(imagePixels(new Uint8Array(5), "image/png")).toBeNull();
    expect(imagePixels(new Uint8Array([0xff, 0xd8, 1, 2, 3, 4, 5, 6, 7, 8, 9]), "image/jpeg")).toBeNull();
    expect(imagePixels(new Uint8Array(30), "image/gif")).toBeNull();
  });
});

describe("attachmentKind", () => {
  it("should sort pictures, PDFs and text or code files, and refuse the rest", () => {
    expect(attachmentKind("shot.png", "image/png")).toBe("image");
    expect(attachmentKind("spec.pdf", "")).toBe("pdf");
    expect(attachmentKind("notes.md", "")).toBe("text");
    expect(attachmentKind("App.tsx", "application/octet-stream")).toBe("text");
    expect(attachmentKind("data.csv", "text/csv")).toBe("text");
    expect(attachmentKind("movie.mov", "video/quicktime")).toBeNull();
    expect(attachmentKind("photo.heic", "image/heic")).toBeNull();
  });
});

describe("attachmentProblem", () => {
  it("should explain a file that's the wrong type, too big or empty", () => {
    expect(attachmentProblem("movie.mov", "video/quicktime", 10)).toMatch(/can't be attached/);
    expect(attachmentProblem("big.txt", "text/plain", MAX_TEXT_BYTES + 1)).toMatch(/too big/);
    expect(attachmentProblem("empty.txt", "text/plain", 0)).toBe("empty.txt is empty.");
    expect(attachmentProblem("ok.png", "image/png", 1000)).toBeNull();
  });
});

describe("assertNewAttachments", () => {
  it("should accept no files and checked files", () => {
    expect(assertNewAttachments(undefined)).toEqual([]);
    const data = new Uint8Array([1, 2]);
    expect(assertNewAttachments([{ name: " a.png ", mediaType: "image/png", data }])).toEqual([{ name: "a.png", mediaType: "image/png", data }]);
  });

  it("should refuse too many files, unreadable ones and ones that aren't allowed", () => {
    const one = { name: "a.txt", mediaType: "text/plain", data: new Uint8Array([65]) };
    expect(() => assertNewAttachments(Array.from({ length: MAX_ATTACHMENTS + 1 }, () => one))).toThrow(`up to ${MAX_ATTACHMENTS}`);
    expect(() => assertNewAttachments([{ name: "a.txt", mediaType: "text/plain", data: "AQ==" }])).toThrow("couldn't be read");
    expect(() => assertNewAttachments([{ name: "a.exe", mediaType: "application/x-msdownload", data: new Uint8Array([1]) }])).toThrow("can't be attached");
  });
});

describe("fittedSize", () => {
  it("should shrink a big picture to the longest side Claude reads, keeping its shape", () => {
    expect(fittedSize(3136, 1960)).toEqual({ width: MAX_IMAGE_SIDE, height: 980 });
    expect(fittedSize(1000, 4000)).toEqual({ width: 392, height: MAX_IMAGE_SIDE });
  });

  it("should leave a picture alone when it's small enough", () => {
    expect(fittedSize(1568, 900)).toBeNull();
  });
});

describe("ATTACH_ACCEPT", () => {
  it("should offer pictures, PDFs and text files in the picker", () => {
    expect(ATTACH_ACCEPT).toContain("image/png");
    expect(ATTACH_ACCEPT).toContain("application/pdf");
    expect(ATTACH_ACCEPT).toContain(".md");
  });
});
