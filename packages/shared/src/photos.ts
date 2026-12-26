/**
 * Photos and videos in an entry body. The body holds "photo" and "video"
 * nodes with the ids of encrypted files; the pictures and videos themselves
 * are never part of the entry file.
 */
export const PHOTO_NODE = "photo";
export const VIDEO_NODE = "video";

export interface PhotoAttrs {
  /** Media id of the photo. */
  media: string;
  /** Media id of the small preview used in lists. */
  thumb: string;
  width: number;
  height: number;
  caption: string;
}

export interface VideoAttrs {
  /** Media ids of the pieces, in order. */
  parts: string[];
  /** Bytes in the whole video. */
  size: number;
  /** Media ids of a still picture and its small preview. Null if the device that added the video couldn't play it. */
  poster: string | null;
  thumb: string | null;
  /** 0 if unknown. */
  width: number;
  height: number;
  /** Seconds; 0 if unknown. */
  duration: number;
  caption: string;
}

export type Attachment = ({ kind: "photo" } & PhotoAttrs) | ({ kind: "video" } & VideoAttrs);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const isMediaId = (x: unknown): x is string => typeof x === "string" && UUID.test(x);

type Node = { type?: unknown; attrs?: Record<string, unknown>; content?: unknown };

function eachNode(body: unknown, visit: (n: Node) => void): void {
  if (!body || typeof body !== "object") return;
  const n = body as Node;
  visit(n);
  if (Array.isArray(n.content)) for (const c of n.content) eachNode(c, visit);
}

const num = (x: unknown) => Number(x) || 0;
const str = (x: unknown) => (typeof x === "string" ? x : "");

/** The photos and videos in a body, in reading order. Nodes with unusable ids are skipped. */
export function attachmentsIn(body: unknown): Attachment[] {
  const out: Attachment[] = [];
  eachNode(body, ({ type, attrs: a }) => {
    if (!a) return;
    const shape = { width: num(a.width), height: num(a.height), caption: str(a.caption) };
    if (type === PHOTO_NODE && isMediaId(a.media)) {
      out.push({ kind: "photo", media: a.media, thumb: isMediaId(a.thumb) ? a.thumb : a.media, ...shape });
    }
    if (type === VIDEO_NODE && Array.isArray(a.parts) && a.parts.length > 0 && a.parts.every(isMediaId)) {
      out.push({
        kind: "video",
        parts: a.parts,
        size: num(a.size),
        poster: isMediaId(a.poster) ? a.poster : null,
        thumb: isMediaId(a.thumb) ? a.thumb : null,
        duration: num(a.duration),
        ...shape,
      });
    }
  });
  return out;
}

export const photosIn = (body: unknown): PhotoAttrs[] => attachmentsIn(body).filter((a) => a.kind === "photo");
export const videosIn = (body: unknown): VideoAttrs[] => attachmentsIn(body).filter((a) => a.kind === "video");

/**
 * Every media file a body mentions. Unused files get deleted, so this counts
 * any id it finds, even in a node that is otherwise unusable.
 */
export function mediaIdsIn(body: unknown): string[] {
  const out: string[] = [];
  eachNode(body, ({ type, attrs: a }) => {
    if (!a || (type !== PHOTO_NODE && type !== VIDEO_NODE)) return;
    for (const id of [a.media, a.thumb, a.poster, ...(Array.isArray(a.parts) ? a.parts : [])]) if (isMediaId(id)) out.push(id);
  });
  return out;
}
