import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { localImageUrl } from "../../src/shared/ipc";

vi.mock("electron", () => ({ net: {}, protocol: {}, clipboard: {}, nativeImage: {}, ClipboardItem: class {} }));

const { chatPictureSource, localImagePath } = await import("../../src/main/assistant/localImageProtocol");

describe("localImagePath", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tc-localimg-")));
  const home = join(root, "home");
  const outside = join(root, "outside");
  mkdirSync(join(home, "RyanBot", "diagrams"), { recursive: true });
  mkdirSync(outside);
  const picture = join(home, "RyanBot", "diagrams", "flow.png");
  writeFileSync(picture, "png");
  writeFileSync(join(home, "notes.txt"), "secret");
  writeFileSync(join(outside, "elsewhere.png"), "png");
  symlinkSync(join(outside, "elsewhere.png"), join(home, "sneaky.png"));

  it("should serve a picture in the home folder by its full path, ~/ path or file:// address", () => {
    expect(localImagePath(localImageUrl(picture), home)).toBe(picture);
    expect(localImagePath(localImageUrl("~/RyanBot/diagrams/flow.png"), home)).toBe(picture);
    expect(localImagePath(localImageUrl(pathToFileURL(picture).toString()), home)).toBe(picture);
  });

  it("should refuse files that aren't pictures, pictures outside the home folder, and links leading out of it", () => {
    expect(localImagePath(localImageUrl(join(home, "notes.txt")), home)).toBeNull();
    expect(localImagePath(localImageUrl(join(outside, "elsewhere.png")), home)).toBeNull();
    expect(localImagePath(localImageUrl(join(home, "..", "outside", "elsewhere.png")), home)).toBeNull();
    expect(localImagePath(localImageUrl(join(home, "sneaky.png")), home)).toBeNull();
  });

  it("should refuse missing files, relative paths and other addresses", () => {
    expect(localImagePath(localImageUrl(join(home, "missing.png")), home)).toBeNull();
    expect(localImagePath(localImageUrl("flow.png"), home)).toBeNull();
    expect(localImagePath("time-center-shot://shot/1/full", home)).toBeNull();
    expect(localImagePath("time-center-file://local/%E0%A4%A", home)).toBeNull();
  });

  it("should copy from the same file a picture is shown from, or from an inline picture, and nothing else", () => {
    expect(chatPictureSource(localImageUrl(picture), home)).toEqual({ path: picture });
    expect(chatPictureSource("data:image/png;base64,iVBORw0KGgo=", home)).toEqual({ dataUrl: "data:image/png;base64,iVBORw0KGgo=" });
    expect(chatPictureSource(localImageUrl(join(outside, "elsewhere.png")), home)).toBeNull();
    expect(chatPictureSource("data:image/svg+xml;base64,PHN2Zz4=", home)).toBeNull();
    expect(chatPictureSource("https://example.com/a.png", home)).toBeNull();
  });
});
