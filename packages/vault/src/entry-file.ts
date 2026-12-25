import { z } from "zod";
import { fromUtf8, open, seal, utf8, type Bytes } from "@journal/crypto";
import { EntrySchema, type Entry } from "@journal/shared";
import type { UnlockedVault } from "./header.ts";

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

function pad(data: Uint8Array): Bytes {
  const total = Math.ceil((data.length + 4) / PAD_BUCKET) * PAD_BUCKET;
  const out = new Uint8Array(total);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(data, 4);
  return out;
}

function unpad(data: Uint8Array): Uint8Array {
  if (data.length < 4) throw new EntryFileError("Entry is truncated");
  const len = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
  if (len > data.length - 4) throw new EntryFileError("Entry is truncated");
  return data.subarray(4, 4 + len);
}

export async function encryptEntry(vault: UnlockedVault, entry: Entry): Promise<string> {
  const valid = EntrySchema.parse(entry);
  if (valid.userId !== vault.header.userId) throw new EntryFileError("Entry belongs to another user");
  const sealed = await seal(vault.entryKey, pad(utf8(JSON.stringify(valid))), entryAad(vault.header.vaultId, valid.id));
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
  const entry = EntrySchema.parse(JSON.parse(fromUtf8(plain)));
  if (entry.id !== expectedId || entry.userId !== vault.header.userId) {
    throw new EntryFileError("Entry does not belong to this vault");
  }
  return entry;
}
