import { existsSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AttachmentStore } from "../../src/main/assistant/AttachmentStore";
import { ATTACHMENT_FILE, MAX_SENT_IMAGE_BYTES } from "../../src/shared/attachments";

describe("AttachmentStore", () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "attachments-"));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it("should save files under random names, shrinking pictures, and read them back", () => {
    const shrunk = new Uint8Array([9, 9]);
    const store = new AttachmentStore(folder, () => ({ data: shrunk, mediaType: "image/jpeg" }));
    const [picture, notes] = store.saveAll([
      { name: "big.png", mediaType: "image/png", data: new Uint8Array(100) },
      { name: "notes.md", mediaType: "", data: new TextEncoder().encode("hello") },
    ]);

    expect(picture).toMatchObject({ name: "big.png", mediaType: "image/jpeg", kind: "image", size: 2 });
    expect(picture.file).toMatch(/\.jpg$/);
    expect(ATTACHMENT_FILE.test(picture.file)).toBe(true);
    expect([...store.read(picture.file)]).toEqual([9, 9]);
    expect(notes).toMatchObject({ name: "notes.md", mediaType: "text/plain", kind: "text", size: 5 });
    expect(store.read(notes.file).toString()).toBe("hello");
  });

  it("should remove what it saved when a later file fails", () => {
    const store = new AttachmentStore(folder, (data, mediaType) =>
      data.byteLength > 10 ? { data: new Uint8Array(MAX_SENT_IMAGE_BYTES + 1), mediaType } : { data, mediaType },
    );
    expect(() =>
      store.saveAll([
        { name: "a.txt", mediaType: "text/plain", data: new Uint8Array([65]) },
        { name: "huge.png", mediaType: "image/png", data: new Uint8Array(20) },
      ]),
    ).toThrow("after shrinking");
    expect(readdirSync(folder)).toEqual([]);
  });

  it("should refuse a picture with too many pixels before decoding it", () => {
    const shrink = vi.fn((data: Uint8Array, mediaType: string) => ({ data, mediaType }));
    const store = new AttachmentStore(folder, shrink);
    const png = new Uint8Array(24);
    new DataView(png.buffer).setUint32(16, 20_000);
    new DataView(png.buffer).setUint32(20, 20_000);
    expect(() => store.saveAll([{ name: "bomb.png", mediaType: "image/png", data: png }])).toThrow("too many pixels");
    expect(shrink).not.toHaveBeenCalled();
  });

  it("should refuse a name that isn't one of its files", () => {
    const store = new AttachmentStore(folder, (data, mediaType) => ({ data, mediaType }));
    expect(() => store.path("../time-center.db")).toThrow("That isn't an attachment.");
    expect(() => store.read("../../etc/passwd")).toThrow("That isn't an attachment.");
  });

  it("should delete files and skip ones already gone", () => {
    const store = new AttachmentStore(folder, (data, mediaType) => ({ data, mediaType }));
    const [saved] = store.saveAll([{ name: "a.txt", mediaType: "text/plain", data: new Uint8Array([65]) }]);
    store.remove([saved.file, "00000000-0000-4000-8000-000000000000.png", "../oops"]);
    expect(existsSync(join(folder, saved.file))).toBe(false);
  });
});
