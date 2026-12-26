import { PHOTO_NODE, VIDEO_NODE, type Entry, type LocationSchema, type Mood } from "@journal/shared";
import { EntryExistsError, MediaError, VIDEO_PART_BYTES, VaultLockedError, importedEntryId, type EntryStore, type MediaStore, type UnlockedVault } from "@journal/vault";
import { dayKeyToIso } from "../journal/dates.ts";
import { preparePhoto } from "../journal/photo-file.ts";
import { prepareVideo } from "../journal/video-file.ts";
import { markAdding } from "../state/activity.ts";
import { baseName, parseAppleEntry, type AppleAsset, type AppleEntry, type Block } from "./apple-html.ts";
import { estimateMood } from "./apple-mood.ts";

export interface PlannedEntry {
  id: string;
  day: string;
  title: string;
  blocks: Block[];
  /** Photos and videos to bring in, in order. */
  media: { kind: "photo" | "video"; file: File }[];
  mood: Mood | null;
  feelings: string[];
  places: { label: string; lat?: number; lon?: number }[];
  /** Workouts, songs and so on, as text. */
  extras: string[];
  /** Photos and videos the entry mentions that aren't in the folder. */
  missing: number;
  /** Things this journal has no place for. */
  unsupported: string[];
  already: boolean;
}

export interface Plan {
  entries: PlannedEntry[];
  /** Entries in Apple's own index that aren't in the folder. */
  absent: number;
  /** Files in Entries that couldn't be read. */
  unreadable: string[];
}

export class NotAnExportError extends Error {}

const pathOf = (f: File) => (f.webkitRelativePath || f.name).normalize("NFC");
const words = (s: unknown) => (typeof s === "string" ? s.split(",").map((w) => w.trim()).filter(Boolean) : []);

/** Look through the chosen folder without changing anything. */
export async function planAppleImport(files: File[], store: EntryStore, vault: UnlockedVault): Promise<Plan> {
  const pages = files.filter((f) => /(^|\/)Entries\/[^/]+\.html?$/i.test(pathOf(f)));
  if (!pages.length) throw new NotAnExportError("No Apple Journal entries were found there. Choose the exported folder itself: the one with Entries and Resources inside.");
  const resources = new Map(files.filter((f) => /(^|\/)Resources\/[^/]+$/i.test(pathOf(f))).map((f) => [baseName(pathOf(f)).toLowerCase(), f]));

  const known = await store.load();
  const ids = new Set([...known.entries.map((e) => e.id), ...known.conflicts.map((c) => c.id), ...known.unreadable.map((u) => u.fileName.slice(0, 36))]);
  const seen = new Map<string, number>();
  const plan: Plan = { entries: [], absent: 0, unreadable: [] };

  for (const page of pages.sort((a, b) => pathOf(a).localeCompare(pathOf(b)))) {
    const name = baseName(pathOf(page));
    const parsed = parseAppleEntry(await page.text(), name);
    if (!parsed) {
      plan.unreadable.push(name);
      continue;
    }
    // Two entries that are the same to the letter are both kept.
    const nth = (seen.get(parsed.identity) ?? 0) + 1;
    seen.set(parsed.identity, nth);
    const id = await importedEntryId(vault, nth === 1 ? parsed.identity : `${parsed.identity}#${nth}`);
    plan.entries.push({ id, already: ids.has(id), ...(await sortAssets(parsed, resources)) });
  }

  const index = files.find((f) => /^([^/]+\/)?index\.html?$/i.test(pathOf(f)));
  if (index) {
    const here = new Set(pages.map((p) => baseName(pathOf(p)).toLowerCase()));
    const links = new DOMParser().parseFromString(await index.text(), "text/html").querySelectorAll("a[href*='Entries/']");
    plan.absent = [...links].filter((a) => !here.has(baseName(a.getAttribute("href")!).normalize("NFC").toLowerCase())).length;
  }
  return plan;
}

async function sortAssets(e: AppleEntry, resources: Map<string, File>): Promise<Omit<PlannedEntry, "id" | "already">> {
  const out: Omit<PlannedEntry, "id" | "already"> = { day: e.day, title: e.title, blocks: e.blocks, media: [], mood: null, feelings: [], places: [], extras: [], missing: 0, unsupported: [] };
  const details = async (a: AppleAsset): Promise<Record<string, unknown>> => {
    try {
      return JSON.parse((await resources.get(`${a.id}.json`.toLowerCase())?.text()) ?? "{}") as Record<string, unknown>;
    } catch {
      return {};
    }
  };
  for (const a of e.assets) {
    const kind = /photo/i.test(a.type) ? "photo" : /video/i.test(a.type) ? "video" : null;
    if (kind) {
      const file = a.file && resources.get(a.file.normalize("NFC").toLowerCase());
      if (file) out.media.push({ kind, file });
      else out.missing++;
      continue;
    }
    const info = await details(a);
    if (a.type === "stateOfMind") {
      const feelings = words(info.labels);
      out.mood ??= estimateMood(feelings);
      out.feelings.push(...feelings, ...words(info.associations));
    } else if (Array.isArray(info.visits) || /map|location|visit/i.test(a.type)) {
      const visits = (Array.isArray(info.visits) ? info.visits : []) as Record<string, unknown>[];
      for (const v of visits) {
        const label = [v.placeName, v.city].find((x): x is string => typeof x === "string" && x.trim() !== "");
        if (!label) continue;
        const [lat, lon] = [Number(v.latitude), Number(v.longitude)];
        const onEarth = v.latitude !== undefined && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
        if (!out.places.some((p) => p.label === label)) out.places.push({ label: label.trim().slice(0, 200), ...(onEarth ? { lat, lon } : {}) });
      }
      if (!visits.length && a.text) out.places.push({ label: a.text.slice(0, 200) });
    } else if (a.text) out.extras.push(`${plainName(a.type)}: ${a.text}`);
    else out.unsupported.push(plainName(a.type).toLowerCase());
  }
  return out;
}

const NAMES: Record<string, string> = { workoutIcon: "Workout", motionActivity: "Activity", thirdPartyMedia: "Media", contact: "Contact", audio: "Audio recording" };
/** "someNewThing" to "Some new thing". */
const plainName = (type: string) => NAMES[type] ?? type.replace(/([A-Z])/g, " $1").toLowerCase().replace(/^\w/, (c) => c.toUpperCase());

export interface ImportOptions {
  moods: boolean;
  tags: boolean;
}

export interface ImportProgress {
  done: number;
  total: number;
  /** What's being brought in now. */
  title: string;
}

const WAITS = [1000, 3000, 10_000, 20_000, 30_000];

/** Storing goes over the network: ride out a dropped connection or a busy server. */
async function patiently<T>(work: () => Promise<T>, signal: AbortSignal): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    signal.throwIfAborted();
    try {
      return await work();
    } catch (e) {
      if (attempt === WAITS.length || e instanceof VaultLockedError || e instanceof MediaError || e instanceof EntryExistsError) throw e;
      await new Promise((r) => setTimeout(r, WAITS[attempt]));
    }
  }
}

/**
 * Bring in the new entries, oldest first. An entry is written only once all
 * its photos and videos are stored, so stopping never leaves half an entry,
 * and importing again carries on with the rest.
 */
export async function runAppleImport(
  plan: Plan,
  { store, media, knownTags, options, signal, onProgress }: { store: EntryStore; media: MediaStore; knownTags: string[]; options: ImportOptions; signal: AbortSignal; onProgress: (p: ImportProgress) => void },
): Promise<{ imported: number; notes: string[] }> {
  const todo = plan.entries.filter((e) => !e.already);
  const notes: string[] = [];
  let imported = 0;
  for (const e of todo) {
    signal.throwIfAborted();
    const name = e.title || "Untitled";
    onProgress({ done: imported, total: todo.length, title: name });
    const attachments: Block[] = [];
    const lost: string[] = [];
    for (const { kind, file } of e.media) {
      signal.throwIfAborted();
      const prepared = await (kind === "photo" ? preparePhoto(file) : prepareVideo(file)).catch((err: unknown) => (err instanceof Error ? err : new Error("It couldn't be read.")));
      if (prepared instanceof Error) {
        lost.push(kind);
        notes.push(`${name}, ${e.day}: ${prepared.message}`);
        continue;
      }
      const put = (bytes: Uint8Array) => patiently(() => media.put(bytes), signal);
      const { width, height } = prepared;
      if ("full" in prepared) {
        attachments.push({ type: PHOTO_NODE, attrs: { media: await put(prepared.full), thumb: await put(prepared.thumb), width, height, caption: "" } });
      } else {
        const poster = prepared.still && (await put(prepared.still.full));
        const thumb = prepared.still && (await put(prepared.still.thumb));
        const parts: string[] = [];
        for (let at = 0; at < file.size; at += VIDEO_PART_BYTES) {
          const piece = new Uint8Array(await file.slice(at, at + VIDEO_PART_BYTES).arrayBuffer());
          const id = crypto.randomUUID();
          await patiently(() => media.putPart(id, piece), signal);
          parts.push(id);
          markAdding();
        }
        attachments.push({ type: VIDEO_NODE, attrs: { parts, size: file.size, poster, thumb, width, height, duration: prepared.duration, caption: "" } });
      }
      markAdding();
    }
    try {
      await patiently(() => store.create(entryFrom(e, attachments, lost, options, knownTags)), signal);
    } catch (err) {
      // Stored by an earlier try whose answer got lost, or by another device.
      if (!(err instanceof EntryExistsError)) throw err;
    }
    e.already = true;
    imported++;
    markAdding();
  }
  onProgress({ done: imported, total: todo.length, title: "" });
  return { imported, notes };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function entryFrom(e: PlannedEntry, attachments: Block[], lost: string[], options: ImportOptions, knownTags: string[]): Parameters<EntryStore["create"]>[0] {
  const say = (text: string): Block => ({ type: "paragraph", content: [{ type: "text", text, marks: [{ type: "italic" }] }] });
  const left = [
    ...(e.missing ? [`${plural(e.missing, "photo or video", "photos or videos")} missing from the export`] : []),
    ...(lost.length ? [`${plural(lost.length, "photo or video", "photos or videos")} that couldn't be read`] : []),
    ...e.unsupported,
  ];
  const after = [
    ...e.extras.map(say),
    ...(e.places.length > 1 ? [say(`Places: ${e.places.map((p) => p.label).join(", ")}`)] : []),
    ...(left.length ? [say(`Not imported from Apple Journal: ${left.join(", ")}.`)] : []),
  ];
  const content = [...attachments, ...e.blocks, ...after];
  // End on text, so there's a place to go on writing below a photo.
  if (content.at(-1)?.type !== "paragraph") content.push({ type: "paragraph" });

  const tags: string[] = [];
  if (options.tags) {
    for (const f of e.feelings) {
      const tag = f.replace(/^#+/, "").replace(/\s+/g, " ").slice(0, 64);
      const same = (t: string) => t.toLowerCase() === tag.toLowerCase();
      if (tag && tags.length < 64 && !tags.some(same)) tags.push(knownTags.find(same) ?? tag);
    }
  }
  return {
    id: e.id,
    title: e.title,
    body: { type: "doc", content },
    entryDate: dayKeyToIso(e.day),
    tags,
    ...(options.moods && e.mood ? { mood: e.mood } : {}),
    ...(e.places[0] ? { location: e.places[0] satisfies Entry["location"] & ReturnType<typeof LocationSchema.parse> } : {}),
  };
}
