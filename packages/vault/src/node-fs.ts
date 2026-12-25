import { mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { TEMP_EXT, assertSafeRelativePath, type VaultFs } from "./fs.ts";

/** Sync clients (OneDrive) briefly lock files on Windows; retry a few times. */
async function withRetry<T>(f: () => Promise<T>): Promise<T> {
  let delay = 25;
  for (let i = 0; ; i++) {
    try {
      return await f();
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (i >= 6 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) throw e;
      await new Promise((r) => setTimeout(r, delay));
      delay *= 2;
    }
  }
}

/** VaultFs on a real directory (Node). Used by the tailnet server and tests. */
export class NodeFs implements VaultFs {
  private readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private abs(path: string): string {
    assertSafeRelativePath(path);
    return join(this.root, ...path.split("/"));
  }

  async readText(path: string): Promise<string> {
    const p = this.abs(path);
    return withRetry(() => readFile(p, "utf8"));
  }

  async writeTextAtomic(path: string, text: string): Promise<void> {
    const target = this.abs(path);
    const tmp = `${target}.${randomUUID()}${TEMP_EXT}`;
    const fh = await open(tmp, "wx", 0o600);
    try {
      await fh.writeFile(text, "utf8");
      await fh.sync();
    } finally {
      await fh.close();
    }
    try {
      await withRetry(() => rename(tmp, target));
    } catch (e) {
      await rm(tmp, { force: true });
      throw e;
    }
  }

  async list(dir: string): Promise<string[]> {
    try {
      return (await readdir(this.abs(dir), { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
      throw e;
    }
  }

  async remove(path: string): Promise<void> {
    const p = this.abs(path);
    await withRetry(() => rm(p, { force: true }));
  }

  async exists(path: string): Promise<boolean> {
    try {
      await stat(this.abs(path));
      return true;
    } catch {
      return false;
    }
  }

  async mkdirp(dir: string): Promise<void> {
    await mkdir(this.abs(dir), { recursive: true, mode: 0o700 });
  }
}
