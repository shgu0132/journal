import { MAX_MEDIA_BYTES } from "@journal/vault";
import { decodeHeic, isHeic } from "../import/heic.ts";

/*
 * Pictures are redrawn before they are stored. That caps their size and
 * leaves out everything hidden in the file: where it was taken, the camera,
 * the original time.
 */

/** What the file picker offers. iPhones convert HEIC to JPEG when HEIC isn't listed. */
export const PHOTO_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";
/** Windows often doesn't know the type of .mov files, so names are listed too. */
export const VIDEO_ACCEPT = "video/mp4,video/quicktime,video/webm,.mov,.mp4,.m4v,.webm";

const FULL_EDGE = 2048;
const THUMB_EDGE = 480;
const MAX_SOURCE_BYTES = 60 * 1024 * 1024;

export interface PreparedPhoto {
  full: Uint8Array;
  thumb: Uint8Array;
  width: number;
  height: number;
}

/** Largest size with the same shape whose long side is at most `edge`; never enlarges. */
export function fitWithin(width: number, height: number, edge: number): { width: number; height: number } {
  const k = Math.min(1, edge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

function draw(source: ImageBitmap | HTMLVideoElement, edge: number, background?: string): HTMLCanvasElement {
  const size = source instanceof HTMLVideoElement ? fitWithin(source.videoWidth, source.videoHeight, edge) : fitWithin(source.width, source.height, edge);
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This device couldn't prepare the photo.");
  if (background) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size.width, size.height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, size.width, size.height);
  return canvas;
}

function encode(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (b) => (b ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error("This device couldn't prepare the photo."))),
      type,
      quality,
    ),
  );
}

function hasTransparency(canvas: HTMLCanvasElement): boolean {
  const { data } = canvas.getContext("2d")!.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i]! < 255) return true;
  return false;
}

export async function preparePhoto(file: Blob & { name?: string }): Promise<PreparedPhoto> {
  const name = file.name ? `"${file.name}"` : "That picture";
  if (file.size > MAX_SOURCE_BYTES) throw new Error(`${name} is too large. Photos can be up to 60 MB.`);
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const converted = isHeic(bytes) ? await decodeHeic(bytes).catch(() => null) : null;
    if (converted) bitmap = converted;
    else throw new Error(`${name} can't be opened here. Use a JPEG, PNG, WebP or GIF picture.`);
  }
  try {
    const canvas = draw(bitmap, FULL_EDGE);
    let full: Uint8Array | null = null;
    // Keep see-through areas (stickers, cut-outs). Browsers without WebP encoding give PNG here.
    if (file.type !== "image/jpeg" && hasTransparency(canvas)) full = await encode(canvas, "image/webp", 0.9);
    if (!full || full.length > MAX_MEDIA_BYTES) full = await encode(draw(bitmap, FULL_EDGE, "#ffffff"), "image/jpeg", 0.86);
    const thumb = await encode(draw(bitmap, THUMB_EDGE, "#ffffff"), "image/jpeg", 0.72);
    return { full, thumb, width: canvas.width, height: canvas.height };
  } finally {
    bitmap.close();
  }
}

/** The frame a video is showing, as a picture and a small preview. */
export async function stillOf(video: HTMLVideoElement): Promise<{ full: Uint8Array; thumb: Uint8Array }> {
  return { full: await encode(draw(video, 1280), "image/jpeg", 0.82), thumb: await encode(draw(video, THUMB_EDGE), "image/jpeg", 0.72) };
}

export const isVideoFile = (f: File): boolean => f.type.startsWith("video/") || (!f.type && /\.(mov|mp4|m4v|webm)$/i.test(f.name));

/** Picture and video files in a paste or a drop. Copied text that carries a picture along (Word, Excel) counts as text. */
export function mediaFilesOf(data: DataTransfer | null): File[] {
  if (!data) return [];
  if (data.getData("text/plain").trim()) return [];
  return [...data.files].filter((f) => f.type.startsWith("image/") || isVideoFile(f));
}
