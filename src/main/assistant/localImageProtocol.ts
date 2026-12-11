import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { ClipboardItem, clipboard, nativeImage, net, protocol } from "electron";
import { LOCAL_IMAGE_SCHEME } from "../../shared/ipc";

/** Picture types a reply may show. SVG is left out: it can carry links and scripts of its own. */
const IMAGE_TYPES = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".heic", ".bmp"]);

/** The largest picture served, so a reply can't make the window read a huge file. */
const MAX_BYTES = 50 * 1024 * 1024;

/**
 * Serves `time-center-file://local/<path>` to RyanBot's replies, so `![…](/path/picture.png)` shows inline. Only
 * picture files inside the home folder are read; anything else is 404, so the window can't use it to read other files.
 * The scheme is declared privileged with the screenshot one (registerScreenshotScheme).
 */
export function handleLocalImageScheme(): void {
  protocol.handle(LOCAL_IMAGE_SCHEME, async (request) => {
    const path = localImagePath(request.url, homedir());
    if (path === null) {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(path).toString());
  });
}

/**
 * Puts a picture from a RyanBot reply on the clipboard as a PNG, read from the original file at full size.
 * @param src The picture's address in the chat: a time-center-file: address or an inline data: picture.
 * @throws When the address isn't a picture the chat may show, or the file can't be read as one.
 */
export async function copyChatPicture(src: unknown): Promise<void> {
  const source = typeof src === "string" ? chatPictureSource(src, homedir()) : null;
  if (source === null) {
    throw new Error("That picture can't be copied.");
  }
  const image = "path" in source ? nativeImage.createFromPath(source.path) : nativeImage.createFromDataURL(source.dataUrl);
  if (image.isEmpty()) {
    throw new Error("That picture is no longer on this Mac.");
  }
  // PNG: lossless, and every app on the Mac pastes it.
  const png = new Blob([new Uint8Array(image.toPNG())], { type: "image/png" });
  await clipboard.write([new ClipboardItem({ "image/png": png })]);
}

/**
 * Says where a chat picture's pixels come from, using the same rules as showing it.
 * @param src The picture's address in the chat.
 * @param home The home folder.
 * @returns The file for a local picture, the data for an inline png/jpeg/gif/webp picture, else null.
 */
export function chatPictureSource(src: string, home: string): { path: string } | { dataUrl: string } | null {
  if (/^data:image\/(?:png|jpe?g|gif|webp);base64,[A-Za-z0-9+/=]+$/i.test(src)) {
    return { dataUrl: src };
  }
  const path = localImagePath(src, home);
  return path === null ? null : { path };
}

/**
 * Works out which file a local picture address points at, and whether it may be shown.
 * @param url e.g. "time-center-file://local/%2FUsers%2Fryan%2Fa.png".
 * @param home The home folder.
 * @returns The file's real path, or null when it isn't a picture file inside the home folder.
 */
export function localImagePath(url: string, home: string): string | null {
  const match = new RegExp(`^${LOCAL_IMAGE_SCHEME}://local/(.+)$`).exec(url);
  if (!match) {
    return null;
  }
  let written: string;
  try {
    written = decodeURIComponent(match[1]);
    if (written.startsWith("file://")) {
      written = fileURLToPath(written);
    }
  } catch {
    return null;
  }
  const expanded = written === "~" || written.startsWith("~/") ? join(home, written.slice(1)) : written;
  if (!isAbsolute(expanded) || !IMAGE_TYPES.has(extname(expanded).toLowerCase())) {
    return null;
  }
  let real: string;
  let realHome: string;
  try {
    // The real path, so a link inside the home folder can't point the window at a file outside it.
    real = realpathSync(resolve(expanded));
    realHome = realpathSync(home);
    const info = statSync(real);
    if (!info.isFile() || info.size > MAX_BYTES) {
      return null;
    }
  } catch {
    return null;
  }
  const inside = relative(realHome, real);
  if (inside === "" || inside.startsWith("..") || isAbsolute(inside)) {
    return null;
  }
  return IMAGE_TYPES.has(extname(real).toLowerCase()) ? real : null;
}
