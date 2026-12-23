import { ENTRIES_DIR, VAULT_HEADER_FILE, type VaultFs } from "./fs.ts";
import { parseHeader, serializeHeader, type VaultHeader } from "./header.ts";

export class VaultFolderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultFolderError";
  }
}

/** Does this folder already hold a journal? */
export async function isVaultFolder(fs: VaultFs): Promise<boolean> {
  return fs.exists(VAULT_HEADER_FILE);
}

/** Lay out a new vault in an empty folder (or one with no vault.json). Never overwrites. */
export async function initVaultFolder(fs: VaultFs, header: VaultHeader): Promise<void> {
  if (await fs.exists(VAULT_HEADER_FILE)) {
    throw new VaultFolderError("This folder already contains a journal. Open it instead.");
  }
  if ((await fs.list(ENTRIES_DIR)).length > 0) {
    throw new VaultFolderError("This folder has an entries folder that isn't part of a journal. Choose an empty folder.");
  }
  await fs.mkdirp(ENTRIES_DIR);
  await fs.writeTextAtomic(VAULT_HEADER_FILE, serializeHeader(header));
}

export async function readVaultHeader(fs: VaultFs): Promise<VaultHeader> {
  if (!(await fs.exists(VAULT_HEADER_FILE))) {
    throw new VaultFolderError("No journal found in this folder.");
  }
  try {
    return parseHeader(await fs.readText(VAULT_HEADER_FILE));
  } catch {
    throw new VaultFolderError("vault.json is damaged or from a newer version of the app.");
  }
}

export async function saveVaultHeader(fs: VaultFs, header: VaultHeader): Promise<void> {
  await fs.writeTextAtomic(VAULT_HEADER_FILE, serializeHeader(header));
}
