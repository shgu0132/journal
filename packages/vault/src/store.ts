import { schemaFor, type Entry } from "@journal/shared";
import { EntryFileError, NewerEntryError, decryptEntry, encryptEntry } from "./entry-file.ts";
import { classifyEntryFileName, entryFileName } from "./filenames.ts";
import { ENTRIES_DIR, ENTRY_EXT, type VaultFs } from "./fs.ts";
import type { UnlockedVault } from "./header.ts";

/* ----------------------------------------------------------------------------
 * Encrypted entry storage. Today it's one file per entry in the vault folder;
 * a database adapter (Oracle 19c or another) can implement EntryStore later.
 *
 * Concurrency model: every entry carries a version. Saving checks the version
 * on disk first, so an edit made on another device since you opened the entry
 * is reported instead of overwritten. When two devices write before syncing,
 * the sync client keeps both files ("<id>-PCNAME.jenc"); those copies are
 * surfaced as conflicts for the user to resolve, never dropped.
 * ------------------------------------------------------------------------- */

export type NewEntry = Pick<Entry, "title" | "body" | "entryDate"> &
  Partial<Pick<Entry, "id" | "bookmarked" | "tags" | "category" | "mood" | "location">>;

export interface Conflict {
  id: string;
  /** The entry as it is under its normal name (null if that file is gone). */
  current: Entry | null;
  /** The other versions the sync client kept, by file name. */
  copies: { fileName: string; entry: Entry }[];
}

export interface Unreadable {
  fileName: string;
  reason: string;
  /** Not damaged: it needs a newer version of the app. */
  newer: boolean;
}

export interface LoadResult {
  /** Newest entryDate first. */
  entries: Entry[];
  conflicts: Conflict[];
  /** Files that look like entries but couldn't be decrypted or parsed. */
  unreadable: Unreadable[];
}

export class EntryConflictError extends Error {
  readonly onDisk: Entry | null;
  constructor(onDisk: Entry | null) {
    super(onDisk ? "This entry was changed on another device." : "This entry was deleted on another device.");
    this.name = "EntryConflictError";
    this.onDisk = onDisk;
  }
}

/** An entry with the id asked for is already there. It is left as it is. */
export class EntryExistsError extends Error {
  constructor() {
    super("This entry is already in the journal.");
    this.name = "EntryExistsError";
  }
}

export interface EntryStore {
  load(): Promise<LoadResult>;
  get(id: string): Promise<Entry | null>;
  /** `input.id` is for imports (see importedEntryId); otherwise the entry gets a random one. */
  create(input: NewEntry): Promise<Entry>;
  /** Save `entry`, which was read at `entry.version`. Returns it at the next version. */
  save(entry: Entry): Promise<Entry>;
  delete(id: string, expectedVersion: number): Promise<void>;
  /**
   * Keep `entry` as a conflict copy next to the entry, without touching it.
   * Used when a save can't go ahead and nobody is there to choose: the text
   * then shows up in "Choose versions" instead of being lost.
   */
  keepAsCopy(entry: Entry): Promise<void>;
  /** Keep `winner` (any of the versions, or a merge) and delete the conflict copies. */
  resolveConflict(conflict: Conflict, winner: Pick<Entry, "title" | "body" | "entryDate" | "bookmarked" | "tags" | "category" | "mood" | "location">): Promise<Entry>;
}

const path = (name: string) => `${ENTRIES_DIR}/${name}`;
const byDateDesc = (a: Entry, b: Entry) =>
  b.entryDate.localeCompare(a.entryDate) || b.createdAt.localeCompare(a.createdAt);

export class FileEntryStore implements EntryStore {
  private readonly fs: VaultFs;
  private readonly vault: UnlockedVault;
  private readonly now: () => Date;

  constructor(fs: VaultFs, vault: UnlockedVault, now: () => Date = () => new Date()) {
    this.fs = fs;
    this.vault = vault;
    this.now = now;
  }

  private async readFile(fileName: string, id: string): Promise<Entry> {
    return decryptEntry(this.vault, await this.fs.readText(path(fileName)), id);
  }

  private async write(entry: Entry): Promise<void> {
    entry.schema = schemaFor(entry);
    await this.fs.writeTextAtomic(path(entryFileName(entry.id)), await encryptEntry(this.vault, entry));
  }

  async load(): Promise<LoadResult> {
    const names = await this.fs.list(ENTRIES_DIR);
    const entries = new Map<string, Entry>();
    const copies = new Map<string, { fileName: string; entry: Entry }[]>();
    const unreadable: Unreadable[] = [];

    await Promise.all(
      names.map(async (fileName) => {
        const kind = classifyEntryFileName(fileName);
        if (kind.kind === "temp" || kind.kind === "other") return;
        try {
          const entry = await this.readFile(fileName, kind.id);
          if (kind.kind === "entry") entries.set(kind.id, entry);
          else copies.set(kind.id, [...(copies.get(kind.id) ?? []), { fileName, entry }]);
        } catch (e) {
          unreadable.push({ fileName, reason: e instanceof EntryFileError ? e.message : "Can't be decrypted", newer: e instanceof NewerEntryError });
        }
      }),
    );

    const conflicts: Conflict[] = [...copies].map(([id, c]) => ({
      id,
      current: entries.get(id) ?? null,
      copies: c.sort((a, b) => a.fileName.localeCompare(b.fileName)),
    }));
    return {
      entries: [...entries.values()].sort(byDateDesc),
      conflicts,
      unreadable: unreadable.sort((a, b) => a.fileName.localeCompare(b.fileName)),
    };
  }

  async get(id: string): Promise<Entry | null> {
    const name = entryFileName(id);
    if (!(await this.fs.exists(path(name)))) return null;
    return this.readFile(name, id);
  }

  async create(input: NewEntry): Promise<Entry> {
    const at = this.now().toISOString();
    if (input.id && (await this.fs.exists(path(entryFileName(input.id))))) throw new EntryExistsError();
    const entry: Entry = {
      schema: 1,
      id: input.id ?? crypto.randomUUID(),
      userId: this.vault.header.userId,
      title: input.title,
      body: input.body,
      entryDate: input.entryDate,
      createdAt: at,
      updatedAt: at,
      version: 1,
      bookmarked: input.bookmarked ?? false,
      tags: input.tags ?? [],
      ...(input.category ? { category: input.category } : {}),
      ...(input.mood ? { mood: input.mood } : {}),
      ...(input.location ? { location: input.location } : {}),
    };
    await this.write(entry);
    return entry;
  }

  async save(entry: Entry): Promise<Entry> {
    const onDisk = await this.get(entry.id);
    if (!onDisk || onDisk.version !== entry.version) throw new EntryConflictError(onDisk);
    const next: Entry = { ...entry, version: entry.version + 1, updatedAt: this.now().toISOString() };
    await this.write(next);
    return next;
  }

  async delete(id: string, expectedVersion: number): Promise<void> {
    const onDisk = await this.get(id);
    if (!onDisk) return;
    if (onDisk.version !== expectedVersion) throw new EntryConflictError(onDisk);
    await this.fs.remove(path(entryFileName(id)));
  }

  async keepAsCopy(entry: Entry): Promise<void> {
    entryFileName(entry.id); // validates the id
    const stamp = this.now().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "z").toLowerCase();
    const copy: Entry = { ...entry, schema: schemaFor(entry), updatedAt: this.now().toISOString() };
    await this.fs.writeTextAtomic(path(`${entry.id}-unsaved-${stamp}${ENTRY_EXT}`), await encryptEntry(this.vault, copy));
  }

  async resolveConflict(conflict: Conflict, winner: Parameters<EntryStore["resolveConflict"]>[1]): Promise<Entry> {
    const all = [conflict.current, ...conflict.copies.map((c) => c.entry)].filter((e): e is Entry => e !== null);
    const base = all[0];
    if (!base) throw new Error("Nothing to resolve");
    const resolved: Entry = {
      ...base,
      title: winner.title,
      body: winner.body,
      entryDate: winner.entryDate,
      bookmarked: winner.bookmarked,
      tags: winner.tags,
      createdAt: all.map((e) => e.createdAt).sort()[0]!,
      updatedAt: this.now().toISOString(),
      version: Math.max(...all.map((e) => e.version)) + 1,
    };
    delete resolved.category;
    delete resolved.mood;
    delete resolved.location;
    if (winner.category) resolved.category = winner.category;
    if (winner.mood) resolved.mood = winner.mood;
    if (winner.location) resolved.location = winner.location;
    await this.write(resolved);
    for (const c of conflict.copies) await this.fs.remove(path(c.fileName));
    return resolved;
  }
}
