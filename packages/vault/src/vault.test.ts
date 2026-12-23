import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MIN_ARGON2, fromBase64Url, toBase64Url } from "@journal/crypto";
import type { Entry } from "@journal/shared";
import {
  EntryFileError,
  MemoryFs,
  TamperedHeaderError,
  UnlockError,
  VAULT_HEADER_FILE,
  assertSafeRelativePath,
  canonicalJson,
  classifyEntryFileName,
  createVault,
  decryptEntry,
  encryptEntry,
  entryFileName,
  parseHeader,
  serializeHeader,
  unlockWithRecoveryKey,
  unlockWithYubiKey,
  type CreatedVault,
  type UnlockedVault,
} from "./index.ts";
import { NodeFs } from "./node-fs.ts";
import { FakeYubiKey, NoYubiKey } from "./testing.ts";

const PASSWORD = "a long enough passphrase";
const fastKdf = MIN_ARGON2; // keep tests quick; production uses DEFAULT_ARGON2

function sampleEntry(vault: UnlockedVault, overrides: Partial<Entry> = {}): Entry {
  const now = new Date("2026-12-23T09:00:00.000Z").toISOString();
  return {
    schema: 1,
    id: crypto.randomUUID(),
    userId: vault.header.userId,
    title: "A quiet morning",
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Notes to self" }] }] },
    entryDate: now,
    createdAt: now,
    updatedAt: now,
    version: 1,
    bookmarked: false,
    tags: ["gratitude"],
    mood: "pleasant",
    ...overrides,
  };
}

describe("vault header: create and unlock", () => {
  const primary = new FakeYubiKey();
  const backup = new FakeYubiKey();
  let created: CreatedVault;

  beforeAll(async () => {
    created = await createVault({
      password: PASSWORD,
      yubikeys: [primary.enrollment("Primary"), backup.enrollment("Backup")],
      kdf: fastKdf,
    });
  });

  it("contains no plaintext secrets and survives a JSON round trip", () => {
    const json = serializeHeader(created.session.header);
    expect(json).not.toContain(PASSWORD);
    expect(json).not.toContain(created.recoveryKey);
    expect(parseHeader(json)).toEqual(created.session.header);
    expect(created.session.header.slots.map((s) => s.kind)).toEqual(["password+yubikey", "password+yubikey", "recovery"]);
  });

  it("unlocks with the password and either YubiKey", async () => {
    const header = parseHeader(serializeHeader(created.session.header));
    for (const key of [primary, backup]) {
      const v = await unlockWithYubiKey(header, PASSWORD, key);
      expect(v.entryKey).toEqual(created.session.entryKey);
      v.lock();
    }
  });

  it("refuses a wrong password, an unknown YubiKey, or no YubiKey", async () => {
    const h = created.session.header;
    await expect(unlockWithYubiKey(h, PASSWORD + "!", primary)).rejects.toBeInstanceOf(UnlockError);
    await expect(unlockWithYubiKey(h, PASSWORD, new FakeYubiKey())).rejects.toBeInstanceOf(UnlockError);
    await expect(unlockWithYubiKey(h, PASSWORD, NoYubiKey)).rejects.toBeInstanceOf(UnlockError);
  });

  it("unlocks with the recovery key, typed sloppily", async () => {
    const typed = created.recoveryKey.toLowerCase().replace(/-/g, " ");
    const v = await unlockWithRecoveryKey(created.session.header, typed);
    expect(v.entryKey).toEqual(created.session.entryKey);
  });

  it("refuses a wrong recovery key", async () => {
    const other = await createVault({ password: PASSWORD, yubikeys: [primary.enrollment("P")], kdf: fastKdf });
    await expect(unlockWithRecoveryKey(created.session.header, other.recoveryKey)).rejects.toBeInstanceOf(UnlockError);
    await expect(unlockWithRecoveryKey(created.session.header, "nope")).rejects.toBeInstanceOf(UnlockError);
  });

  it("detects a tampered header (e.g. a slot removed or userId changed)", async () => {
    const h = structuredClone(created.session.header);
    h.slots = h.slots.filter((s) => s.kind !== "recovery");
    await expect(unlockWithYubiKey(h, PASSWORD, primary)).rejects.toBeInstanceOf(TamperedHeaderError);

    const h2 = structuredClone(created.session.header);
    h2.userId = crypto.randomUUID();
    await expect(unlockWithYubiKey(h2, PASSWORD, primary)).rejects.toBeInstanceOf(TamperedHeaderError);
  });

  it("refuses KDF parameters lowered below the floor", async () => {
    const h = structuredClone(created.session.header);
    h.kdf.memoryKiB = 1024;
    await expect(unlockWithYubiKey(h, PASSWORD, primary)).rejects.toThrow(/out of the allowed range/);
  });

  it("wipes keys on lock", async () => {
    const v = await unlockWithYubiKey(created.session.header, PASSWORD, primary);
    v.lock();
    expect(v.entryKey.every((b) => b === 0)).toBe(true);
    expect(v.dek.every((b) => b === 0)).toBe(true);
  });

  it("requires a strong-enough password and at least one YubiKey", async () => {
    await expect(createVault({ password: "short", yubikeys: [primary.enrollment("P")], kdf: fastKdf })).rejects.toThrow();
    await expect(createVault({ password: PASSWORD, yubikeys: [], kdf: fastKdf })).rejects.toThrow(/YubiKey/);
  });

  it("supports FIDO2 hmac-secret keys alongside OTP keys", async () => {
    const fido = new FakeYubiKey("fido2-hmac-secret");
    const otp = new FakeYubiKey("otp-hmac-sha1");
    const c = await createVault({
      password: PASSWORD,
      yubikeys: [fido.enrollment("FIDO2"), otp.enrollment("OTP")],
      kdf: fastKdf,
    });
    for (const key of [fido, otp]) {
      const v = await unlockWithYubiKey(c.session.header, PASSWORD, key);
      expect(v.entryKey).toEqual(c.session.entryKey);
    }
  });
});

describe("entry files", () => {
  let vault: UnlockedVault;
  let otherVault: UnlockedVault;

  beforeAll(async () => {
    vault = (await createVault({ password: PASSWORD, yubikeys: [new FakeYubiKey().enrollment("P")], kdf: fastKdf })).session;
    otherVault = (await createVault({ password: PASSWORD, yubikeys: [new FakeYubiKey().enrollment("P")], kdf: fastKdf })).session;
  });

  it("round-trips an entry and leaks no plaintext", async () => {
    const entry = sampleEntry(vault);
    const file = await encryptEntry(vault, entry);
    for (const secret of ["A quiet morning", "Notes to self", "gratitude", "pleasant", "2026-12-23"]) {
      expect(file).not.toContain(secret);
    }
    expect(await decryptEntry(vault, file, entry.id)).toEqual(entry);
  });

  it("pads plaintext so similar-length entries have the same file size", async () => {
    const a = await encryptEntry(vault, sampleEntry(vault, { title: "a" }));
    const b = await encryptEntry(vault, sampleEntry(vault, { title: "a much longer title here" }));
    expect(a.length).toBe(b.length);
  });

  it("rejects a file renamed to another entry's id", async () => {
    const entry = sampleEntry(vault);
    const file = await encryptEntry(vault, entry);
    await expect(decryptEntry(vault, file, crypto.randomUUID())).rejects.toBeInstanceOf(EntryFileError);
  });

  it("rejects an entry file whose id field was rewritten", async () => {
    const entry = sampleEntry(vault);
    const parsed = JSON.parse(await encryptEntry(vault, entry));
    const otherId = crypto.randomUUID();
    parsed.id = otherId;
    await expect(decryptEntry(vault, JSON.stringify(parsed), otherId)).rejects.toThrow();
  });

  it("rejects an entry copied from another vault", async () => {
    const entry = sampleEntry(otherVault);
    const file = await encryptEntry(otherVault, entry);
    await expect(decryptEntry(vault, file, entry.id)).rejects.toThrow();
  });

  it("rejects tampered ciphertext and garbage", async () => {
    const entry = sampleEntry(vault);
    const parsed = JSON.parse(await encryptEntry(vault, entry));
    const ct = fromBase64Url(parsed.ct);
    ct[10]! ^= 0xff;
    parsed.ct = toBase64Url(ct);
    await expect(decryptEntry(vault, JSON.stringify(parsed), entry.id)).rejects.toThrow();
    await expect(decryptEntry(vault, "not json", entry.id)).rejects.toBeInstanceOf(EntryFileError);
  });

  it("refuses to encrypt invalid entries or another user's entry", async () => {
    await expect(encryptEntry(vault, sampleEntry(vault, { title: "x".repeat(501) }))).rejects.toThrow();
    await expect(encryptEntry(vault, sampleEntry(vault, { userId: crypto.randomUUID() }))).rejects.toBeInstanceOf(EntryFileError);
  });
});

describe("entry file names and sync conflict copies", () => {
  const id = "3f2b6c1e-8a4d-4c2e-9b1a-0d5e7f9a1b2c";

  it("recognises canonical entries", () => {
    expect(classifyEntryFileName(`${id}.jenc`)).toEqual({ kind: "entry", id });
    expect(entryFileName(id)).toBe(`${id}.jenc`);
  });

  it.each([
    `${id}-DESKTOP-4F2K1.jenc`, // OneDrive
    `${id} (1).jenc`, // OneDrive / iCloud
    `${id} (Sam's conflicted copy 2026-12-23).jenc`, // Dropbox
    `${id.toUpperCase()}.jenc`,
  ])("flags %s as a conflict copy of the entry", (name) => {
    expect(classifyEntryFileName(name)).toEqual({ kind: "conflict", id });
  });

  it("ignores temp files and unrelated files", () => {
    expect(classifyEntryFileName(`${id}.jenc.abc.tmp`)).toEqual({ kind: "temp" });
    expect(classifyEntryFileName("desktop.ini")).toEqual({ kind: "other" });
  });

  it("refuses ids that aren't lowercase UUIDs", () => {
    expect(() => entryFileName("../vault")).toThrow();
  });
});

describe("filesystem layer", () => {
  it("rejects paths that escape the vault", () => {
    for (const bad of ["../x", "/etc/passwd", "a/../../b", "C:/x", "a\\b", "", "a//b"]) {
      expect(() => assertSafeRelativePath(bad)).toThrow();
    }
    expect(() => assertSafeRelativePath("entries/x.jenc")).not.toThrow();
  });

  it("MemoryFs lists only direct children", async () => {
    const fs = new MemoryFs();
    await fs.writeTextAtomic("entries/a.jenc", "1");
    await fs.writeTextAtomic("entries/sub/b.jenc", "2");
    expect(await fs.list("entries")).toEqual(["a.jenc"]);
  });

  describe("NodeFs on a real directory", () => {
    let dir: string;
    beforeAll(async () => {
      dir = await mkdtemp(join(tmpdir(), "journal-vault-test-"));
    });
    afterAll(async () => {
      await rm(dir, { recursive: true, force: true });
    });

    it("writes atomically, leaves no temp files, and reads back", async () => {
      const fs = new NodeFs(dir);
      await fs.mkdirp("entries");
      await fs.writeTextAtomic("entries/a.jenc", "first");
      await fs.writeTextAtomic("entries/a.jenc", "second");
      expect(await fs.readText("entries/a.jenc")).toBe("second");
      expect(await readdir(join(dir, "entries"))).toEqual(["a.jenc"]);
      expect(await fs.list("missing")).toEqual([]);
      expect(await fs.exists("entries/a.jenc")).toBe(true);
      await fs.remove("entries/a.jenc");
      expect(await fs.exists("entries/a.jenc")).toBe(false);
    });

    it("stores a full vault: header + entry, readable after reopening", async () => {
      const yk = new FakeYubiKey();
      const { session } = await createVault({ password: PASSWORD, yubikeys: [yk.enrollment("P")], kdf: fastKdf });
      const fs = new NodeFs(dir);
      await fs.writeTextAtomic(VAULT_HEADER_FILE, serializeHeader(session.header));
      const entry = sampleEntry(session);
      await fs.writeTextAtomic(`entries/${entryFileName(entry.id)}`, await encryptEntry(session, entry));
      session.lock();

      const reopened = await unlockWithYubiKey(parseHeader(await new NodeFs(dir).readText(VAULT_HEADER_FILE)), PASSWORD, yk);
      const text = await fs.readText(`entries/${entryFileName(entry.id)}`);
      expect(await decryptEntry(reopened, text, entry.id)).toEqual(entry);
    });
  });
});

describe("canonicalJson", () => {
  it("is independent of key order", () => {
    expect(canonicalJson({ b: 1, a: [{ d: 2, c: 3 }] })).toBe(canonicalJson({ a: [{ c: 3, d: 2 }], b: 1 }));
    expect(canonicalJson({ a: undefined, b: null })).toBe('{"b":null}');
  });
});
