/** What kind of file an attachment is, which decides how Claude is shown it. */
export type AttachmentKind = "image" | "pdf" | "text";

/** A file attached to a message, as saved. */
export interface AssistantAttachment {
  /** Its name in the attachments folder, e.g. "3f2c…e1.png". */
  file: string;
  /** Its name as you gave it, e.g. "Screenshot 2026-12-01.png". */
  name: string;
  mediaType: string;
  kind: AttachmentKind;
  /** Bytes, as saved. */
  size: number;
}

/** A file pasted, dropped or picked in the window, on its way to being saved. */
export interface NewAttachment {
  name: string;
  mediaType: string;
  data: Uint8Array;
}

/** The most files one message can carry. */
export const MAX_ATTACHMENTS = 10;

/** The biggest picture accepted, before it's shrunk to what Claude reads. */
export const MAX_IMAGE_BYTES = 20 * 1024 * 1024;

/** The biggest picture Claude takes once shrunk. */
export const MAX_SENT_IMAGE_BYTES = 5 * 1024 * 1024;

/** The biggest PDF accepted. */
export const MAX_PDF_BYTES = 20 * 1024 * 1024;

/** The biggest text file accepted (about 50,000 words). */
export const MAX_TEXT_BYTES = 300 * 1024;

/** Picture types Claude reads. */
const IMAGE_TYPES: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/** File endings read as plain text, whatever type the Mac gives them. */
const TEXT_ENDINGS = [
  "txt", "md", "markdown", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml", "html", "htm", "css", "log", "sql",
  "ts", "tsx", "js", "jsx", "mjs", "cjs", "py", "rb", "go", "rs", "java", "kt", "swift", "c", "h", "cpp", "hpp", "cs",
  "sh", "zsh", "bash", "toml", "ini", "gradle", "properties", "feature", "svg",
];

/** What the file picker offers. */
export const ATTACH_ACCEPT = [...Object.keys(IMAGE_TYPES), "application/pdf", ...TEXT_ENDINGS.map((ending) => `.${ending}`)].join(",");

/** A saved attachment's name in the folder: a random id and an ending, so a name from the window can't reach other files. */
export const ATTACHMENT_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(png|jpg|gif|webp|pdf|txt)$/;

/** The most pixels a picture may have: decoding a bigger one to shrink it could run the app out of memory. */
export const MAX_IMAGE_PIXELS = 100_000_000;

/** Types worked out from a file's ending, for files the Mac gives no type. */
const TYPES_BY_ENDING: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  pdf: "application/pdf",
};

/**
 * A file's type: the one the Mac gave, or else one worked out from its ending (a dropped file sometimes comes
 * with none).
 * @param name Its name.
 * @param mediaType Its type as given ("" when unknown).
 * @returns The type, still "" when neither tells.
 */
export function mediaTypeOf(name: string, mediaType: string): string {
  if (mediaType) {
    return mediaType;
  }
  const ending = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  return TYPES_BY_ENDING[ending] ?? "";
}

/**
 * How many pixels a PNG or JPEG has, read from its header without decoding it.
 * @param data The file.
 * @param mediaType Its type.
 * @returns Width times height, or null when the header can't be read or it's another type.
 */
export function imagePixels(data: Uint8Array, mediaType: string): number | null {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  if (mediaType === "image/png") {
    return data.byteLength >= 24 ? view.getUint32(16) * view.getUint32(20) : null;
  }
  if (mediaType !== "image/jpeg") {
    return null;
  }
  let at = 2;
  while (at + 9 <= data.byteLength) {
    if (data[at] !== 0xff) {
      return null;
    }
    const marker = data[at + 1];
    if (marker === 0xff) {
      at++;
      continue;
    }
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return view.getUint16(at + 5) * view.getUint16(at + 7);
    }
    if (marker === 0xda) {
      return null;
    }
    at += 2 + view.getUint16(at + 2);
  }
  return null;
}

/**
 * What kind of attachment a file is.
 * @param name Its name.
 * @param mediaType Its type, as the Mac gave it ("" when unknown).
 * @returns The kind, or null when Claude can't read it.
 */
export function attachmentKind(name: string, mediaType: string): AttachmentKind | null {
  if (IMAGE_TYPES[mediaType]) {
    return "image";
  }
  if (mediaType === "application/pdf" || /\.pdf$/i.test(name)) {
    return "pdf";
  }
  const lower = name.toLowerCase();
  if (mediaType.startsWith("text/") || TEXT_ENDINGS.some((ending) => lower.endsWith(`.${ending}`))) {
    return "text";
  }
  return null;
}

/**
 * The ending a saved attachment gets.
 * @param kind Its kind.
 * @param mediaType Its type.
 * @returns The ending, without the dot.
 */
export function attachmentEnding(kind: AttachmentKind, mediaType: string): string {
  if (kind === "image") {
    return IMAGE_TYPES[mediaType] ?? "png";
  }
  return kind === "pdf" ? "pdf" : "txt";
}

/**
 * Why a file can't be attached, in words for the person attaching it.
 * @param name Its name.
 * @param mediaType Its type.
 * @param size Its size in bytes.
 * @returns The problem, or null when it's fine.
 */
export function attachmentProblem(name: string, mediaType: string, size: number): string | null {
  const kind = attachmentKind(name, mediaType);
  if (kind === null) {
    return `${name} can't be attached: use a picture (PNG, JPEG, GIF, WebP), a PDF, or a text or code file.`;
  }
  const limit = kind === "image" ? MAX_IMAGE_BYTES : kind === "pdf" ? MAX_PDF_BYTES : MAX_TEXT_BYTES;
  if (size > limit) {
    return `${name} is too big (${formatBytes(size)}); the limit for ${kind === "text" ? "a text file" : kind === "pdf" ? "a PDF" : "a picture"} is ${formatBytes(limit)}.`;
  }
  if (size === 0) {
    return `${name} is empty.`;
  }
  return null;
}

/**
 * Checks the files sent from the window with a message.
 * @param input What came from the window.
 * @returns The files.
 */
export function assertNewAttachments(input: unknown): NewAttachment[] {
  if (input === undefined || input === null) {
    return [];
  }
  if (!Array.isArray(input)) {
    throw new Error("Those attachments couldn't be read.");
  }
  if (input.length > MAX_ATTACHMENTS) {
    throw new Error(`Attach up to ${MAX_ATTACHMENTS} files to one message.`);
  }
  return input.map((item: unknown) => {
    const file = (typeof item === "object" && item !== null ? item : {}) as { name?: unknown; mediaType?: unknown; data?: unknown };
    if (typeof file.name !== "string" || typeof file.mediaType !== "string" || !(file.data instanceof Uint8Array)) {
      throw new Error("Those attachments couldn't be read.");
    }
    const name = file.name.trim().slice(0, 200) || "file";
    const mediaType = mediaTypeOf(name, file.mediaType);
    const problem = attachmentProblem(name, mediaType, file.data.byteLength);
    if (problem) {
      throw new Error(problem);
    }
    return { name, mediaType, data: file.data };
  });
}

/**
 * A size in words.
 * @param bytes The size.
 * @returns e.g. "2.4 MB" or "830 KB".
 */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** The longest side Claude reads a picture at; bigger ones are shrunk to this first. */
export const MAX_IMAGE_SIDE = 1568;

/**
 * The size to shrink a picture to so its longest side is at most MAX_IMAGE_SIDE, keeping its shape.
 * @param width Its width in pixels.
 * @param height Its height in pixels.
 * @returns The new size, or null when it's small enough already.
 */
export function fittedSize(width: number, height: number): { width: number; height: number } | null {
  const longest = Math.max(width, height);
  if (longest <= MAX_IMAGE_SIDE || width <= 0 || height <= 0) {
    return null;
  }
  const scale = MAX_IMAGE_SIDE / longest;
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}
