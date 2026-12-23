import { mkdir, open, readFile, readdir, rename, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { TEMP_EXT, assertSafeRelativePath, type VaultFs } from "./fs.ts";

/** VaultFs on a real directory (Node). Used by tests and tooling. */
export class NodeFs implements VaultFs {
  constructor(private readonly root: string) {}

  private abs(path: string): string {
    assertSafeRelativePath(path);
    return join(this.root, ...path.split("/"));
  }

  async readText(path: string): Promise<string> {
    return readFile(this.abs(path), "utf8");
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
      await rename(tmp, target);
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
    await rm(this.abs(path), { force: true });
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
