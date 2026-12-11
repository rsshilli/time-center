import { Menu, type BrowserWindow, type ContextMenuParams, type MenuItemConstructorOptions } from "electron";

/**
 * Gives the window the right-click menu a Mac app is expected to have: Copy Image on a picture, and Cut, Copy,
 * Paste and Select All where they apply. Electron shows no menu at all on its own.
 * @param window The app's window.
 */
export function addContextMenu(window: BrowserWindow): void {
  window.webContents.on("context-menu", (_event, params) => {
    const items = contextMenuItems(params, () => window.webContents.copyImageAt(params.x, params.y));
    if (items.length > 0 && !window.isDestroyed()) {
      Menu.buildFromTemplate(items).popup({ window });
    }
  });
}

/**
 * Picks the right-click menu's items for what was clicked.
 * @param params What Electron says is under the pointer: a picture, selected text, a text box.
 * @param copyImage Copies the picture under the pointer.
 * @returns The items, or none when there is nothing to offer.
 */
export function contextMenuItems(
  params: Pick<ContextMenuParams, "mediaType" | "hasImageContents" | "selectionText" | "isEditable" | "editFlags">,
  copyImage: () => void,
): MenuItemConstructorOptions[] {
  const items: MenuItemConstructorOptions[] = [];
  if (params.mediaType === "image" && params.hasImageContents) {
    items.push({ label: "Copy Image", click: copyImage });
  }
  if (params.isEditable) {
    items.push(
      { role: "cut", enabled: params.editFlags.canCut },
      { role: "copy", enabled: params.editFlags.canCopy },
      { role: "paste", enabled: params.editFlags.canPaste },
      { role: "selectAll" },
    );
  } else if (params.selectionText.trim() !== "") {
    items.push({ role: "copy" });
  }
  return items;
}
