import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MIN_ARGON2 } from "@journal/crypto";
import {
  DeviceLocks,
  EntryConflictError,
  FileEntryStore,
  LOCK_STALE_MS,
  createVault,
  encryptEntry,
  initVaultFolder,
  newDeviceId,
  readVaultHeader,
  unlockWithYubiKey,
  type NewEntry,
  type UnlockedVault,
} from "./index.ts";
import { NodeFs } from "./node-fs.ts";
import { FakeYubiKey } from "./testing.ts";

/*
 * Two "devices" (laptop and browser) open the same vault folder, the way they
 * would through OneDrive or the Tailscale server. Each unlocks on its own.
 */

const PW = "a long enough passphrase";
let dir: string;
let laptop: { fs: NodeFs; vault: UnlockedVault; store: FileEntryStore };
let browser: { fs: NodeFs; vault: UnlockedVault; store: FileEntryStore };

const note = (title: string, text = "body"): NewEntry => ({
  title,
  body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] },
  entryDate: "2026-12-23T08:00:00.000Z",
});

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "journal-store-test-"));
  const key = new FakeYubiKey();
  const { session } = await createVault({ password: PW, yubikeys: [key.enrollment("Main")], kdf: MIN_ARGON2 });
  await initVaultFolder(new NodeFs(dir), session.header);
  const open = async () => {
    const fs = new NodeFs(dir);
    const vault = await unlockWithYubiKey(await readVaultHeader(fs), PW, key);
    return { fs, vault, store: new FileEntryStore(fs, vault) };
  };
  laptop = await open();
  browser = await open();
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("categories", () => {
  it("are kept, cleared and marked so versions without them leave the entry alone", async () => {
    const e = await laptop.store.create({ ...note("Lisbon"), category: "Travel" });
    expect(e.schema).toBe(3);
    const read = (await browser.store.get(e.id))!;
    expect(read.category).toBe("Travel");
    const { category: _, ...without } = read;
    const saved = await browser.store.save(without);
    expect(saved.schema).toBe(1);
    expect((await laptop.store.get(e.id))!.category).toBeUndefined();
  });

  it("follow the version chosen in a conflict", async () => {
    const e = await laptop.store.create({ ...note("Lisbon"), category: "Travel" });
    await browser.store.keepAsCopy({ ...e, category: "Work" });
    const { conflicts } = await laptop.store.load();
    const kept = await laptop.store.resolveConflict(conflicts[0]!, conflicts[0]!.copies[0]!.entry);
    expect(kept.category).toBe("Work");
  });

  it("an entry from a newer version is reported as such, not as damaged", async () => {
    const e = await laptop.store.create(note("From the future"));
    const { seal, utf8 } = await import("@journal/crypto");
    const { pad } = await import("./padding.ts");
    const sealed = await seal(laptop.vault.entryKey, pad(utf8(JSON.stringify({ ...e, schema: 99 })), 1024), `journal/v1/entry|${laptop.vault.header.vaultId}|${e.id}`);
    await writeFile(join(dir, "entries", `${e.id}.jenc`), JSON.stringify({ format: "journal-entry", v: 1, id: e.id, ...sealed }));
    expect((await browser.store.load()).unreadable).toEqual([{ fileName: `${e.id}.jenc`, reason: "Made with a newer version of Journal", newer: true }]);
  });
});

describe("entries", () => {
  it("creates, lists newest first, reads and deletes", async () => {
    const a = await laptop.store.create({ ...note("Older"), entryDate: "2026-12-01T08:00:00.000Z" });
    const b = await laptop.store.create(note("Newer"));
    expect(a.version).toBe(1);
    expect(a.userId).toBe(laptop.vault.header.userId);

    const { entries, conflicts, unreadable } = await browser.store.load();
    expect(entries.map((e) => e.title)).toEqual(["Newer", "Older"]);
    expect(conflicts).toEqual([]);
    expect(unreadable).toEqual([]);
    expect(await browser.store.get(a.id)).toEqual(a);

    await browser.store.delete(b.id, 1);
    expect(await laptop.store.get(b.id)).toBeNull();
    expect((await laptop.store.load()).entries).toHaveLength(1);
  });

  it("stores nothing readable on disk", async () => {
    await laptop.store.create(note("Therapy notes", "I felt anxious today"));
    const files = await readdir(join(dir, "entries"));
    expect(files).toHaveLength(1);
    const { readFile } = await import("node:fs/promises");
    const raw = await readFile(join(dir, "entries", files[0]!), "utf8");
    expect(raw).not.toMatch(/Therapy|anxious/);
  });

  it("bumps the version on each save", async () => {
    const e = await laptop.store.create(note("Draft"));
    const e2 = await laptop.store.save({ ...e, title: "Draft 2" });
    const e3 = await laptop.store.save({ ...e2, title: "Draft 3" });
    expect([e2.version, e3.version]).toEqual([2, 3]);
    expect((await browser.store.get(e.id))?.title).toBe("Draft 3");
  });
});

describe("edits from two devices", () => {
  it("refuses to overwrite a newer version saved elsewhere", async () => {
    const e = await laptop.store.create(note("Shared"));
    const fromBrowser = (await browser.store.get(e.id))!;
    await laptop.store.save({ ...e, title: "Laptop edit" });

    const err = await browser.store.save({ ...fromBrowser, title: "Browser edit" }).catch((x) => x);
    expect(err).toBeInstanceOf(EntryConflictError);
    expect((err as EntryConflictError).onDisk?.title).toBe("Laptop edit");
    expect((await laptop.store.get(e.id))?.title).toBe("Laptop edit");
  });

  it("reports an edit to an entry deleted elsewhere", async () => {
    const e = await laptop.store.create(note("Gone"));
    await browser.store.delete(e.id, 1);
    const err = await laptop.store.save({ ...e, title: "Edit" }).catch((x) => x);
    expect(err).toBeInstanceOf(EntryConflictError);
    expect((err as EntryConflictError).onDisk).toBeNull();
  });

  it("refuses to delete an entry changed elsewhere", async () => {
    const e = await laptop.store.create(note("Keep me"));
    await browser.store.save({ ...(await browser.store.get(e.id))!, title: "Changed" });
    await expect(laptop.store.delete(e.id, 1)).rejects.toBeInstanceOf(EntryConflictError);
  });
});

describe("sync-client conflict copies", () => {
  it("surfaces OneDrive copies and resolves them without losing either version", async () => {
    const e = await laptop.store.create(note("Trip"));
    // Both devices edit v1 while offline. OneDrive keeps the laptop's file
    // under the normal name and renames the browser's to "<id>-LENOVO.jenc".
    const browserSide = await browser.store.save({ ...e, title: "Trip (browser)" });
    await copyFile(join(dir, "entries", `${e.id}.jenc`), join(dir, "entries", `${e.id}-LENOVO.jenc`));
    const laptopSide = { ...e, title: "Trip (laptop)", version: 2 };
    await laptop.fs.writeTextAtomic(`entries/${e.id}.jenc`, await encryptEntry(laptop.vault, laptopSide));

    const { entries, conflicts } = await laptop.store.load();
    expect(entries.map((x) => x.title)).toEqual(["Trip (laptop)"]);
    expect(conflicts).toHaveLength(1);
    const c = conflicts[0]!;
    expect(c.id).toBe(e.id);
    expect(c.current?.title).toBe("Trip (laptop)");
    expect(c.copies.map((x) => [x.fileName, x.entry.title])).toEqual([[`${e.id}-LENOVO.jenc`, browserSide.title]]);

    const resolved = await laptop.store.resolveConflict(c, { ...c.copies[0]!.entry, title: "Trip (merged)" });
    expect(resolved.version).toBe(3);
    const after = await browser.store.load();
    expect(after.conflicts).toEqual([]);
    expect(after.entries.map((x) => x.title)).toEqual(["Trip (merged)"]);
    expect(await readdir(join(dir, "entries"))).toEqual([`${e.id}.jenc`]);
  });

  it("lists damaged files instead of failing, and ignores temp files", async () => {
    await laptop.store.create(note("Fine"));
    await writeFile(join(dir, "entries", "3f2b6c1e-8a4d-4c2e-9b1a-0d5e7f9a1b2c.jenc"), "garbage");
    await writeFile(join(dir, "entries", "3f2b6c1e-8a4d-4c2e-9b1a-0d5e7f9a1b2c.jenc.ab12.tmp"), "partial");
    await writeFile(join(dir, "entries", "desktop.ini"), "[.ShellClassInfo]");
    const { entries, unreadable } = await browser.store.load();
    expect(entries.map((e) => e.title)).toEqual(["Fine"]);
    expect(unreadable).toEqual([{ fileName: "3f2b6c1e-8a4d-4c2e-9b1a-0d5e7f9a1b2c.jenc", reason: "Not a journal entry file", newer: false }]);
  });
});

describe("device locks", () => {
  it("shows other open devices, hides stale and released ones", async () => {
    let now = new Date("2026-12-23T10:00:00.000Z");
    const clock = () => now;
    const a = new DeviceLocks(laptop.fs, laptop.vault, newDeviceId(), "Lenovo laptop", clock);
    const b = new DeviceLocks(browser.fs, browser.vault, newDeviceId(), "Phone browser", clock);

    await a.heartbeat();
    expect(await a.others()).toEqual([]);
    expect((await b.others()).map((l) => l.label)).toEqual(["Lenovo laptop"]);

    now = new Date(now.getTime() + LOCK_STALE_MS + 1000);
    expect(await b.others()).toEqual([]);

    await a.heartbeat();
    expect(await b.others()).toHaveLength(1);
    await a.release();
    expect(await b.others()).toEqual([]);
  });

  it("keeps the device label encrypted and ignores junk lock files", async () => {
    const a = new DeviceLocks(laptop.fs, laptop.vault, newDeviceId(), "Lenovo laptop");
    await a.heartbeat();
    const files = await readdir(join(dir, "locks"));
    const { readFile } = await import("node:fs/promises");
    expect(await readFile(join(dir, "locks", files[0]!), "utf8")).not.toContain("Lenovo");

    await writeFile(join(dir, "locks", `${newDeviceId()}.lock`), "{}");
    await writeFile(join(dir, "locks", "notes.txt"), "hi");
    const b = new DeviceLocks(browser.fs, browser.vault, newDeviceId(), "Phone");
    expect((await b.others()).map((l) => l.label)).toEqual(["Lenovo laptop"]);
  });
});

describe("keeping unsaved text", () => {
  it("parks a draft that lost a race as a conflict copy, then resolves it", async () => {
    const mine = await laptop.store.create(note("Shared", "first"));
    await browser.store.save({ ...mine, body: note("", "from the browser").body });
    const draft = { ...mine, body: note("", "typed on the laptop").body };
    await expect(laptop.store.save(draft)).rejects.toBeInstanceOf(EntryConflictError);

    await laptop.store.keepAsCopy(draft);
    const { entries, conflicts } = await laptop.store.load();
    expect(entries).toHaveLength(1);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]!.copies[0]!.fileName).toMatch(new RegExp(`^${mine.id}-unsaved-\\d{8}t\\d{6}z\\.jenc$`));
    expect(JSON.stringify(conflicts[0]!.copies[0]!.entry.body)).toContain("typed on the laptop");

    await laptop.store.resolveConflict(conflicts[0]!, conflicts[0]!.copies[0]!.entry);
    const after = await laptop.store.load();
    expect(after.conflicts).toHaveLength(0);
    expect(JSON.stringify(after.entries[0]!.body)).toContain("typed on the laptop");
  });

  it("brings back an entry deleted elsewhere when its copy is kept", async () => {
    const e = await laptop.store.create(note("Gone"));
    await browser.store.delete(e.id, e.version);
    await laptop.store.keepAsCopy({ ...e, title: "Gone, but kept" });
    const { conflicts } = await laptop.store.load();
    expect(conflicts[0]!.current).toBeNull();
    await laptop.store.resolveConflict(conflicts[0]!, conflicts[0]!.copies[0]!.entry);
    expect((await laptop.store.load()).entries.map((x) => x.title)).toEqual(["Gone, but kept"]);
  });
});
