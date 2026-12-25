import { ENTRY_EXT, TEMP_EXT } from "./fs.ts";

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const CANONICAL = new RegExp(`^(${UUID})\\${ENTRY_EXT}$`);
const STARTS_WITH_ID = new RegExp(`^(${UUID})(.+)\\${ENTRY_EXT}$`);

export type EntryFileName =
  | { kind: "entry"; id: string }
  /** A copy made by a sync client (OneDrive "-PCNAME", "(1)", Dropbox "conflicted copy"...). */
  | { kind: "conflict"; id: string }
  /** Leftover from an interrupted atomic write. */
  | { kind: "temp" }
  | { kind: "other" };

export function classifyEntryFileName(name: string): EntryFileName {
  if (name.endsWith(TEMP_EXT)) return { kind: "temp" };
  const lower = name.toLowerCase();
  const canonical = CANONICAL.exec(lower);
  if (canonical && name === lower) return { kind: "entry", id: canonical[1]! };
  const copy = STARTS_WITH_ID.exec(lower) ?? (canonical ? [lower, canonical[1]] : null);
  if (copy) return { kind: "conflict", id: copy[1]! };
  return { kind: "other" };
}

export function entryFileName(id: string): string {
  if (!CANONICAL.test(id + ENTRY_EXT)) throw new Error("Entry id must be a lowercase UUID");
  return id + ENTRY_EXT;
}
