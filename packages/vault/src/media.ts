import { z } from "zod";
import { open, seal, type Bytes } from "@journal/crypto";
import { isMediaId, mediaIdsIn } from "@journal/shared";
import { MEDIA_DIR, MEDIA_EXT, type VaultFs } from "./fs.ts";
import { assertUnlocked, type UnlockedVault } from "./header.ts";
import { pad, unpad } from "./padding.ts";
import type { LoadResult } from "./store.ts";

/* ----------------------------------------------------------------------------
 * media/<uuid>.jmed: one encrypted file per picture. Files are written once
 * and never changed, so syncing can't produce two versions of one. The id is
 * bound into the ciphertext, like an entry's. Sizes are padded to 16 KiB.
 *
 * Deleting a photo or an entry doesn't delete the file at once: undo, a cut
 * and paste, or another device may still need it. sweepMedia() clears files
 * that nothing has used for a while.
 * ------------------------------------------------------------------------- */

const PAD_BUCKET = 16 * 1024;
/** Largest picture stored. The server's request limit (8 MiB of text) has to fit it. */
export const MAX_MEDIA_BYTES = 5 * 1024 * 1024;
/** How long a file stays after nothing uses it any more. */
export const MEDIA_GRACE_MS = 7 * 24 * 60 * 60 * 1000;

const MediaFileSchema = z.object({
  format: z.literal("journal-media"),
  v: z.literal(1),
  id: z.uuid(),
  iv: z.string(),
  ct: z.string(),
});

const mediaAad = (vaultId: string, id: string) => `journal/v1/media|${vaultId}|${id}`;

export class MediaError extends Error {
  /** "missing" may just mean the file hasn't synced to this device yet. */
  readonly kind: "missing" | "damaged" | "unsupported";
  constructor(kind: MediaError["kind"], message: string) {
    super(message);
    this.name = "MediaError";
    this.kind = kind;
  }
}

export type ImageType = "image/jpeg" | "image/png" | "image/webp" | "image/gif";

/** The type from the bytes themselves. Only these four are stored or shown (no SVG: it can hold scripts). */
export function sniffImage(b: Uint8Array): ImageType | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 4) === "GIF8") return "image/gif";
  return null;
}

export interface MediaStore {
  /** Encrypt and store a picture; returns its new id. */
  put(bytes: Uint8Array): Promise<string>;
  get(id: string): Promise<{ bytes: Bytes; type: ImageType }>;
  list(): Promise<string[]>;
  remove(id: string): Promise<void>;
}

function mediaPath(id: string): string {
  if (!isMediaId(id)) throw new MediaError("damaged", "Not a photo id");
  return `${MEDIA_DIR}/${id}${MEDIA_EXT}`;
}

export class FileMediaStore implements MediaStore {
  private readonly fs: VaultFs;
  private readonly vault: UnlockedVault;

  constructor(fs: VaultFs, vault: UnlockedVault) {
    this.fs = fs;
    this.vault = vault;
  }

  async put(bytes: Uint8Array): Promise<string> {
    if (!sniffImage(bytes)) throw new MediaError("unsupported", "Not a supported picture");
    if (bytes.length > MAX_MEDIA_BYTES) throw new MediaError("unsupported", "The picture is too large");
    const id = crypto.randomUUID();
    assertUnlocked(this.vault);
    const sealed = await seal(this.vault.mediaKey, pad(bytes, PAD_BUCKET), mediaAad(this.vault.header.vaultId, id));
    await this.fs.mkdirp(MEDIA_DIR); // vaults from before photos don't have it
    await this.fs.writeTextAtomic(mediaPath(id), JSON.stringify({ format: "journal-media", v: 1, id, ...sealed }) + "\n");
    return id;
  }

  async get(id: string): Promise<{ bytes: Bytes; type: ImageType }> {
    const path = mediaPath(id);
    if (!(await this.fs.exists(path))) throw new MediaError("missing", "This photo isn't in the journal folder.");
    const text = await this.fs.readText(path);
    assertUnlocked(this.vault);
    let plain: Uint8Array | null;
    try {
      const file = MediaFileSchema.parse(JSON.parse(text));
      if (file.id !== id) throw new Error("renamed");
      plain = unpad(await open(this.vault.mediaKey, file, mediaAad(this.vault.header.vaultId, id)));
    } catch {
      throw new MediaError("damaged", "This photo can't be decrypted.");
    }
    const type = plain && sniffImage(plain);
    if (!plain || !type) throw new MediaError("damaged", "This photo is damaged.");
    return { bytes: plain.slice() as Bytes, type };
  }

  async list(): Promise<string[]> {
    return (await this.fs.list(MEDIA_DIR))
      .filter((n) => n.endsWith(MEDIA_EXT))
      .map((n) => n.slice(0, -MEDIA_EXT.length))
      .filter(isMediaId);
  }

  async remove(id: string): Promise<void> {
    await this.fs.remove(mediaPath(id));
  }
}

/** When each unused media file was first noticed (ISO time by id). Kept per device. */
export type UnusedSince = Record<string, string>;

/**
 * Delete media files that no entry or conflict copy has used for
 * MEDIA_GRACE_MS, as seen from this device. Returns the updated notes.
 * Does nothing if any entry couldn't be read, since it may be using them.
 */
export async function sweepMedia(media: MediaStore, data: LoadResult, since: UnusedSince, now: Date): Promise<UnusedSince> {
  if (data.unreadable.length > 0) return since;
  const used = new Set<string>();
  for (const e of data.entries) for (const id of mediaIdsIn(e.body)) used.add(id);
  for (const c of data.conflicts) for (const { entry } of c.copies) for (const id of mediaIdsIn(entry.body)) used.add(id);
  const next: UnusedSince = {};
  for (const id of await media.list()) {
    if (used.has(id)) continue;
    const first = since[id];
    const at = first ? Date.parse(first) : NaN;
    if (Number.isNaN(at)) next[id] = now.toISOString();
    else if (now.getTime() - at >= MEDIA_GRACE_MS) await media.remove(id);
    else next[id] = first!;
  }
  return next;
}
