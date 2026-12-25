/**
 * The minimal filesystem the vault needs. Paths are relative to the vault
 * root and always use "/". Implementations: MemoryFs (tests), NodeFs
 * (`@journal/vault/node`), and a Tauri plugin-fs adapter in the desktop app.
 */
export interface VaultFs {
  readText(path: string): Promise<string>;
  /** Must be atomic: readers see the old or the new file, never a partial one. */
  writeTextAtomic(path: string, text: string): Promise<void>;
  /** File names (not paths) directly inside `dir`; empty if it doesn't exist. */
  list(dir: string): Promise<string[]>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
  mkdirp(dir: string): Promise<void>;
}

export const VAULT_HEADER_FILE = "vault.json";
export const ENTRIES_DIR = "entries";
export const ENTRY_EXT = ".jenc";
export const MEDIA_DIR = "media";
export const MEDIA_EXT = ".jmed";
export const TEMP_EXT = ".tmp";

export function assertSafeRelativePath(path: string): void {
  if (
    path === "" ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0") ||
    /^[A-Za-z]:/.test(path) ||
    path.split("/").some((seg) => seg === "" || seg === "." || seg === "..")
  ) {
    throw new Error(`Unsafe vault path: ${path}`);
  }
}

/** In-memory filesystem for tests and previews. */
export class MemoryFs implements VaultFs {
  readonly files = new Map<string, string>();
  private readonly dirs = new Set<string>();

  async readText(path: string): Promise<string> {
    assertSafeRelativePath(path);
    const v = this.files.get(path);
    if (v === undefined) throw Object.assign(new Error(`Not found: ${path}`), { code: "ENOENT" });
    return v;
  }
  async writeTextAtomic(path: string, text: string): Promise<void> {
    assertSafeRelativePath(path);
    this.files.set(path, text);
  }
  async list(dir: string): Promise<string[]> {
    assertSafeRelativePath(dir);
    const prefix = dir + "/";
    return [...this.files.keys()]
      .filter((p) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
      .map((p) => p.slice(prefix.length));
  }
  async remove(path: string): Promise<void> {
    assertSafeRelativePath(path);
    this.files.delete(path);
  }
  async exists(path: string): Promise<boolean> {
    assertSafeRelativePath(path);
    return this.files.has(path) || this.dirs.has(path);
  }
  async mkdirp(dir: string): Promise<void> {
    assertSafeRelativePath(dir);
    this.dirs.add(dir);
  }
}
