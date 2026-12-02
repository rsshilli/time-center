import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ATTACHMENT_FILE,
  type AssistantAttachment,
  MAX_IMAGE_PIXELS,
  MAX_SENT_IMAGE_BYTES,
  type NewAttachment,
  attachmentEnding,
  attachmentKind,
  formatBytes,
  imagePixels,
} from "../../shared/attachments";

/** Shrinks a picture to what Claude reads; the same picture back when it can't or needn't. */
export type ShrinkImage = (data: Uint8Array, mediaType: string) => { data: Uint8Array; mediaType: string };

/**
 * The files attached to RyanBot messages, kept in a folder on this Mac (like screenshots, they aren't in the weekly
 * backup). Each is saved under a random name; the message keeps that name and the one you gave it.
 */
export class AttachmentStore {
  /**
   * @param folder Where the files go.
   * @param shrink Shrinks pictures before they're saved.
   */
  constructor(
    private readonly folder: string,
    private readonly shrink: ShrinkImage,
  ) {}

  /**
   * Saves files sent with a message. If one fails, the ones already saved are removed.
   * @param files The files, already checked.
   * @returns How each was saved.
   */
  saveAll(files: readonly NewAttachment[]): AssistantAttachment[] {
    const saved: AssistantAttachment[] = [];
    try {
      for (const file of files) {
        saved.push(this.save(file));
      }
    } catch (error) {
      this.remove(saved.map((each) => each.file));
      throw error;
    }
    return saved;
  }

  /**
   * Reads a saved file.
   * @param file Its name in the folder.
   * @returns Its bytes.
   */
  read(file: string): Buffer {
    return readFileSync(this.path(file));
  }

  /**
   * Where a saved file is, for opening it.
   * @param file Its name in the folder, checked so it can't point anywhere else.
   * @returns The full path.
   */
  path(file: string): string {
    if (!ATTACHMENT_FILE.test(file)) {
      throw new Error("That isn't an attachment.");
    }
    return join(this.folder, file);
  }

  /**
   * Deletes saved files; ones already gone are skipped.
   * @param files Their names in the folder.
   */
  remove(files: readonly string[]): void {
    for (const file of files) {
      if (ATTACHMENT_FILE.test(file)) {
        rmSync(join(this.folder, file), { force: true });
      }
    }
  }

  /**
   * Saves one file, shrinking a picture first.
   * @param file The file.
   * @returns How it was saved.
   */
  private save(file: NewAttachment): AssistantAttachment {
    const kind = attachmentKind(file.name, file.mediaType);
    if (kind === null) {
      throw new Error(`${file.name} can't be attached.`);
    }
    let { data, mediaType } = file;
    if (kind === "image") {
      const pixels = imagePixels(data, mediaType);
      if (pixels !== null && pixels > MAX_IMAGE_PIXELS) {
        throw new Error(`${file.name} is too many pixels to shrink safely; take a smaller screenshot or crop it first.`);
      }
      ({ data, mediaType } = this.shrink(data, mediaType));
      if (data.byteLength > MAX_SENT_IMAGE_BYTES) {
        throw new Error(`${file.name} is still ${formatBytes(data.byteLength)} after shrinking; Claude takes pictures up to ${formatBytes(MAX_SENT_IMAGE_BYTES)}.`);
      }
    } else if (kind === "text") {
      mediaType = "text/plain";
    } else {
      mediaType = "application/pdf";
    }
    mkdirSync(this.folder, { recursive: true });
    const name = `${randomUUID()}.${attachmentEnding(kind, mediaType)}`;
    writeFileSync(join(this.folder, name), data);
    return { file: name, name: file.name, mediaType, kind, size: data.byteLength };
  }
}
