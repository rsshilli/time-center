import { describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ Menu: {} }));

const { contextMenuItems } = await import("../src/main/contextMenu");

/** What Electron reports for a right-click on plain page text with nothing selected. */
const PLAIN = {
  mediaType: "none",
  hasImageContents: false,
  selectionText: "",
  isEditable: false,
  editFlags: { canCut: false, canCopy: false, canPaste: true, canUndo: false, canRedo: false, canDelete: false, canSelectAll: true, canEditRichly: false },
} as const;

describe("contextMenuItems", () => {
  it("should offer Copy Image on a picture, and copy that picture when picked", () => {
    const copyImage = vi.fn();
    const items = contextMenuItems({ ...PLAIN, mediaType: "image", hasImageContents: true }, copyImage);
    expect(items.map((item) => item.label ?? item.role)).toEqual(["Copy Image"]);
    (items[0].click as () => void)();
    expect(copyImage).toHaveBeenCalledOnce();
  });

  it("should offer Copy for selected text, the edit items in a text box, and nothing on bare page", () => {
    expect(contextMenuItems({ ...PLAIN, selectionText: "hello" }, vi.fn()).map((item) => item.role)).toEqual(["copy"]);
    expect(contextMenuItems({ ...PLAIN, isEditable: true }, vi.fn()).map((item) => item.role)).toEqual(["cut", "copy", "paste", "selectAll"]);
    expect(contextMenuItems(PLAIN, vi.fn())).toEqual([]);
  });
});
