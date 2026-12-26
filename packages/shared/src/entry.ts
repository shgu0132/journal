import { z } from "zod";
import { photosIn, videosIn } from "./photos.ts";

/** Moods offered in the UI, from unpleasant to pleasant (like Apple's State of Mind scale). */
export const MOODS = [
  "very-unpleasant",
  "unpleasant",
  "slightly-unpleasant",
  "neutral",
  "slightly-pleasant",
  "pleasant",
  "very-pleasant",
] as const;

export const MoodSchema = z.enum(MOODS);
export type Mood = z.infer<typeof MoodSchema>;

export const LocationSchema = z.object({
  label: z.string().max(200),
  lat: z.number().min(-90).max(90).optional(),
  lon: z.number().min(-180).max(180).optional(),
});

/**
 * A journal entry as it exists in memory after decryption.
 * Everything here, including title, dates and tags, is stored encrypted.
 * `body` is TipTap/ProseMirror JSON. It is kept opaque here so the
 * storage layer has no dependency on the editor.
 */
export const EntrySchema = z.object({
  /**
   * What the entry needs from the app: 1 is text only, 2 has photos, 3 has a
   * category (and maybe photos), 4 has a video (and maybe the rest). Versions of the app that don't know a number
   * refuse the file and leave it alone, where they would otherwise drop the
   * part they don't know about on the next save.
   */
  schema: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  id: z.uuid(),
  /** Single-user in v1, but carried everywhere so multi-user can come later. */
  userId: z.uuid(),
  title: z.string().max(500),
  body: z.unknown(),
  /** The day the entry is about; user-editable. ISO 8601. */
  entryDate: z.iso.datetime({ offset: true }),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
  /** Monotonic counter used to detect concurrent edits across synced devices. */
  version: z.number().int().nonnegative(),
  bookmarked: z.boolean(),
  tags: z.array(z.string().min(1).max(64)).max(64),
  /** The one category the entry is filed under. */
  category: z.string().min(1).max(64).optional(),
  mood: MoodSchema.optional(),
  location: LocationSchema.optional(),
});

export type Entry = z.infer<typeof EntrySchema>;
export const NEWEST_SCHEMA = 4;

/** The lowest schema that covers what's in the entry, so older apps can still read the rest. */
export function schemaFor(e: Pick<Entry, "body" | "category">): Entry["schema"] {
  return videosIn(e.body).length > 0 ? 4 : e.category ? 3 : photosIn(e.body).length > 0 ? 2 : 1;
}
