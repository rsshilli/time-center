import { realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { net, protocol } from "electron";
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
