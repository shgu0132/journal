/**
 * Photos in an entry body. The body holds a "photo" node with the ids of two
 * encrypted files (the photo and a small preview); the picture itself is
 * never part of the entry file.
 */
export const PHOTO_NODE = "photo";

export interface PhotoAttrs {
  /** Media id of the photo. */
  media: string;
  /** Media id of the small preview used in lists. */
  thumb: string;
  width: number;
  height: number;
  caption: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isMediaId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);

type Node = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown };

/** The photos in a body, in reading order. Nodes with unusable ids are skipped. */
export function photosIn(body: unknown): PhotoAttrs[] {
  const out: PhotoAttrs[] = [];
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    const n = x as Node;
    if (n.type === PHOTO_NODE && isMediaId(n.attrs?.media)) {
      const { media, thumb, width, height, caption } = n.attrs;
      out.push({
        media,
        thumb: isMediaId(thumb) ? thumb : media,
        width: Number(width) || 0,
        height: Number(height) || 0,
        caption: typeof caption === "string" ? caption : "",
      });
    }
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(body);
  return out;
}

/** Every media file a body needs. */
export const mediaIdsIn = (body: unknown): string[] => photosIn(body).flatMap((p) => [p.media, p.thumb]);
