import { z } from "zod";
import { fromUtf8, open, seal, utf8 } from "@journal/crypto";
import { EntrySchema, NEWEST_SCHEMA, type Entry } from "@journal/shared";
import { assertUnlocked, type UnlockedVault } from "./header.ts";
import { pad, unpad } from "./padding.ts";

/* ----------------------------------------------------------------------------
 * entries/<uuid>.jenc: one encrypted file per journal entry.
 * The id appears in clear (it's the filename anyway) and is bound into the
 * AES-GCM additional data, so a file renamed or copied over another fails
 * to decrypt. Plaintext is padded to 1 KiB buckets to blur entry length.
 * ------------------------------------------------------------------------- */

const PAD_BUCKET = 1024;

const EntryFileSchema = z.object({
  format: z.literal("journal-entry"),
  v: z.literal(1),
  id: z.uuid(),
  iv: z.string(),
  ct: z.string(),
});

const entryAad = (vaultId: string, id: string) => `journal/v1/entry|${vaultId}|${id}`;

export class EntryFileError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EntryFileError";
  }
}

/** Readable, but it holds something this version of the app doesn't know about. */
export class NewerEntryError extends EntryFileError {
  constructor() {
    super("Made with a newer version of Journal");
    this.name = "NewerEntryError";
  }
}

export async function encryptEntry(vault: UnlockedVault, entry: Entry): Promise<string> {
  const valid = EntrySchema.parse(entry);
  assertUnlocked(vault);
  if (valid.userId !== vault.header.userId) throw new EntryFileError("Entry belongs to another user");
  const sealed = await seal(vault.entryKey, pad(utf8(JSON.stringify(valid)), PAD_BUCKET), entryAad(vault.header.vaultId, valid.id));
  return JSON.stringify({ format: "journal-entry", v: 1, id: valid.id, ...sealed }) + "\n";
}

/** Decrypt an entry file. `expectedId` comes from the filename. */
export async function decryptEntry(vault: UnlockedVault, fileText: string, expectedId: string): Promise<Entry> {
  let file: z.infer<typeof EntryFileSchema>;
  try {
    file = EntryFileSchema.parse(JSON.parse(fileText));
  } catch {
    throw new EntryFileError("Not a journal entry file");
  }
  if (file.id !== expectedId) throw new EntryFileError("Entry file was renamed");
  const plain = unpad(await open(vault.entryKey, file, entryAad(vault.header.vaultId, file.id)));
  if (!plain) throw new EntryFileError("Entry is truncated");
  const raw = JSON.parse(fromUtf8(plain)) as { schema?: unknown } | null;
  if (typeof raw?.schema === "number" && raw.schema > NEWEST_SCHEMA) throw new NewerEntryError();
  const entry = EntrySchema.parse(raw);
  if (entry.id !== expectedId || entry.userId !== vault.header.userId) {
    throw new EntryFileError("Entry does not belong to this vault");
  }
  return entry;
}
