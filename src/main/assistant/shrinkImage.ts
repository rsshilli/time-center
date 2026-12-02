import { nativeImage } from "electron";
import { fittedSize } from "../../shared/attachments";

/**
 * Shrinks a PNG or JPEG so its longest side is what Claude reads (it would shrink it anyway), keeping the format;
 * a big PNG that's still over 3.5 MB becomes a JPEG. GIF and WebP pictures, and ones already small, come back as
 * they were.
 * @param data The picture.
 * @param mediaType Its type.
 * @returns The picture to save, and its type.
 */
export function shrinkImage(data: Uint8Array, mediaType: string): { data: Uint8Array; mediaType: string } {
  if (mediaType !== "image/png" && mediaType !== "image/jpeg") {
    return { data, mediaType };
  }
  const image = nativeImage.createFromBuffer(Buffer.from(data));
  if (image.isEmpty()) {
    return { data, mediaType };
  }
  const { width, height } = image.getSize();
  const size = fittedSize(width, height);
  if (!size && data.byteLength <= 3.5 * 1024 * 1024) {
    return { data, mediaType };
  }
  const resized = size ? image.resize({ ...size, quality: "best" }) : image;
  if (mediaType === "image/png") {
    const png = resized.toPNG();
    if (png.byteLength <= 3.5 * 1024 * 1024) {
      return { data: png, mediaType };
    }
  }
  return { data: resized.toJPEG(88), mediaType: "image/jpeg" };
}
