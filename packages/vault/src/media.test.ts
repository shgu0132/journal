import { beforeEach, describe, expect, it } from "vitest";
import { MIN_ARGON2, randomBytes } from "@journal/crypto";
import {
  FileEntryStore,
  FileMediaStore,
  MAX_MEDIA_BYTES,
  MEDIA_GRACE_MS,
  MemoryFs,
  VIDEO_PART_BYTES,
  VaultLockedError,
  createVault,
  sniffImage,
  sniffVideo,
  sweepMedia,
  type UnlockedVault,
} from "./index.ts";
import { FakeYubiKey } from "./testing.ts";

let fs: MemoryFs;
let vault: UnlockedVault;
let media: FileMediaStore;
let entries: FileEntryStore;

const jpeg = (size = 5000) => {
  const b = new Uint8Array(size);
  b.set(randomBytes(Math.min(size, 4096)));
  b.set([0xff, 0xd8, 0xff, 0xe0]);
  return b;
};
const bodyWith = (id: string, thumb = id) => ({ type: "doc", content: [{ type: "photo", attrs: { media: id, thumb, width: 4, height: 3, caption: "" } }] });
const at = "2026-12-25T08:00:00.000Z";

beforeEach(async () => {
  fs = new MemoryFs();
  vault = (await createVault({ password: "a long enough passphrase", yubikeys: [new FakeYubiKey().enrollment("k")], kdf: MIN_ARGON2 })).session;
  media = new FileMediaStore(fs, vault);
  entries = new FileEntryStore(fs, vault);
});

describe("photo files", () => {
  it("round-trips a picture and hides its content and exact size", async () => {
    const pic = jpeg(5000);
    const id = await media.put(pic);
    const got = await media.get(id);
    expect(got.type).toBe("image/jpeg");
    expect(got.bytes).toEqual(pic);
    expect(await media.list()).toEqual([id]);
    const other = await media.put(jpeg(9000));
    expect(fs.files.get(`media/${id}.jmed`)!.length).toBe(fs.files.get(`media/${other}.jmed`)!.length);
  });

  it("refuses a file swapped for another, a damaged one, and one that isn't there", async () => {
    const a = await media.put(jpeg());
    const b = await media.put(jpeg());
    const swapped = JSON.parse(fs.files.get(`media/${b}.jmed`)!);
    fs.files.set(`media/${a}.jmed`, JSON.stringify({ ...swapped, id: a }));
    await expect(media.get(a)).rejects.toMatchObject({ kind: "damaged" });
    fs.files.set(`media/${b}.jmed`, "junk");
    await expect(media.get(b)).rejects.toMatchObject({ kind: "damaged" });
    await expect(media.get(crypto.randomUUID())).rejects.toMatchObject({ kind: "missing" });
    await expect(media.get("../vault")).rejects.toMatchObject({ kind: "damaged" });
  });

  it("stores only real pictures of a sensible size", async () => {
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
    await expect(media.put(new TextEncoder().encode("<svg/>"))).rejects.toMatchObject({ kind: "unsupported" });
    await expect(media.put(jpeg(MAX_MEDIA_BYTES + 1))).rejects.toMatchObject({ kind: "unsupported" });
  });
});

describe("videos", () => {
  const ftyp = (brand: string) => new TextEncoder().encode(`\0\0\0\x14ftyp${brand}\0\0\0\0`);
  const videoBody = (parts: string[], extra = {}) => ({ type: "doc", content: [{ type: "video", attrs: { parts, size: 9, poster: null, thumb: null, caption: "", ...extra } }] });

  it("round-trips a piece, and never mixes pieces up with pictures or each other", async () => {
    const [a, b] = [crypto.randomUUID(), crypto.randomUUID()];
    const bytes = randomBytes(40_000);
    await media.putPart(a, bytes);
    await media.putPart(b, jpeg());
    expect(await media.getPart(a)).toEqual(bytes);
    await expect(media.get(b)).rejects.toMatchObject({ kind: "damaged" });
    fs.files.set(`media/${a}.jmed`, JSON.stringify({ ...JSON.parse(fs.files.get(`media/${b}.jmed`)!), id: a }));
    await expect(media.getPart(a)).rejects.toMatchObject({ kind: "damaged" });
    await expect(media.getPart(await media.put(jpeg()))).rejects.toMatchObject({ kind: "damaged" });
    await expect(media.getPart(crypto.randomUUID())).rejects.toMatchObject({ kind: "missing" });
    await expect(media.putPart("../vault", bytes)).rejects.toBeInstanceOf(Error);
    await expect(media.putPart(a, new Uint8Array(VIDEO_PART_BYTES + 1))).rejects.toMatchObject({ kind: "unsupported" });
  });

  it("knows videos by content, and doesn't take HEIC pictures or web pages for one", () => {
    expect(sniffVideo(ftyp("qt  "))).toBe("video/quicktime");
    expect(sniffVideo(ftyp("isom"))).toBe("video/mp4");
    expect(sniffVideo(ftyp("mp42"))).toBe("video/mp4");
    expect(sniffVideo(ftyp("heic"))).toBeNull();
    expect(sniffVideo(ftyp("avif"))).toBeNull();
    expect(sniffVideo(new TextEncoder().encode("<html>"))).toBeNull();
    expect(sniffVideo(new Uint8Array())).toBeNull();
  });

  it("marks the entry for newer apps only, and keeps every piece while it's used", async () => {
    const parts = [crypto.randomUUID(), crypto.randomUUID()];
    for (const p of parts) await media.putPart(p, randomBytes(10));
    const poster = await media.put(jpeg());
    const e = await entries.create({ title: "", body: videoBody(parts, { poster }), entryDate: at, category: "Trips" });
    expect(e.schema).toBe(4);
    const old = Object.fromEntries([...parts, poster].map((id) => [id, "2020-01-01T00:00:00.000Z"]));
    await sweepMedia(media, await entries.load(), old, new Date());
    expect(await media.list()).toHaveLength(3);
    // Even if one id in the list is junk, the good ones still count as used.
    await entries.save({ ...e, body: videoBody([...parts, "junk"], { poster }) });
    await sweepMedia(media, await entries.load(), old, new Date());
    expect(await media.list()).toHaveLength(3);
  });
});

describe("after locking", () => {
  it("writes nothing, instead of encrypting with the wiped key", async () => {
    vault.lock();
    await expect(entries.create({ title: "secret", body: {}, entryDate: at })).rejects.toBeInstanceOf(VaultLockedError);
    await expect(media.put(jpeg())).rejects.toBeInstanceOf(VaultLockedError);
    await expect(media.putPart(crypto.randomUUID(), jpeg())).rejects.toBeInstanceOf(VaultLockedError);
    expect(fs.files.size).toBe(0);
  });
});

describe("entries with photos", () => {
  it("are marked so versions without photo support leave them alone", async () => {
    const id = await media.put(jpeg());
    const e = await entries.create({ title: "", body: bodyWith(id), entryDate: at });
    expect(e.schema).toBe(2);
    expect((await entries.get(e.id))!.schema).toBe(2);
    const plain = await entries.save({ ...e, body: { type: "doc", content: [] } });
    expect(plain.schema).toBe(1);
  });
});

describe("clearing unused photos", () => {
  const day0 = new Date("2026-12-25T00:00:00.000Z");
  const later = new Date(day0.getTime() + MEDIA_GRACE_MS);

  it("deletes a file only after it has been unused for the whole grace period", async () => {
    const used = await media.put(jpeg());
    const thumb = await media.put(jpeg());
    const orphan = await media.put(jpeg());
    await entries.create({ title: "", body: bodyWith(used, thumb), entryDate: at });
    let since = await sweepMedia(media, await entries.load(), {}, day0);
    expect(Object.keys(since)).toEqual([orphan]);
    since = await sweepMedia(media, await entries.load(), since, new Date(later.getTime() - 1));
    expect(await media.list()).toHaveLength(3);
    since = await sweepMedia(media, await entries.load(), since, later);
    expect((await media.list()).sort()).toEqual([used, thumb].sort());
    expect(since).toEqual({});
  });

  it("starts over when a photo is used again, and counts conflict copies as use", async () => {
    const id = await media.put(jpeg());
    const old = { [id]: "2020-01-01T00:00:00.000Z" };
    const e = await entries.create({ title: "", body: { type: "doc" }, entryDate: at });
    await entries.keepAsCopy({ ...e, body: bodyWith(id) });
    expect(await sweepMedia(media, await entries.load(), old, later)).toEqual({});
    expect(await media.list()).toEqual([id]);
  });

  it("deletes nothing while any entry can't be read", async () => {
    const id = await media.put(jpeg());
    fs.files.set(`entries/${crypto.randomUUID()}.jenc`, "junk");
    await sweepMedia(media, await entries.load(), { [id]: "2020-01-01T00:00:00.000Z" }, later);
    expect(await media.list()).toEqual([id]);
  });
});
