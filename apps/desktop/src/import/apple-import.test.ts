import { describe, expect, it } from "vitest";
import { MIN_ARGON2 } from "@journal/crypto";
import { EntryExistsError, FileEntryStore, MemoryFs, createVault, importedEntryId } from "@journal/vault";
import { FakeYubiKey } from "@journal/vault/testing";
import { baseName, entryDay } from "./apple-html.ts";
import { entryFrom, type PlannedEntry } from "./apple-import.ts";
import { estimateMood } from "./apple-mood.ts";
import { isDisplayP3, isHeic } from "./heic.ts";

const vaultOf = async () =>
  (await createVault({ password: "a long enough passphrase", yubikeys: [new FakeYubiKey().enrollment("k")], kdf: MIN_ARGON2 })).session;

const planned = (extra: Partial<PlannedEntry> = {}): PlannedEntry => ({
  id: "0b0e7a52-7a3c-4c1f-9a37-0d8c5a1f2b3c",
  day: "2025-03-16",
  title: "T",
  blocks: [{ type: "paragraph", content: [{ type: "text", text: "Hi" }] }],
  media: [],
  mood: "pleasant",
  feelings: ["Calm", "family", "calm"],
  places: [],
  extras: [],
  missing: 0,
  unsupported: [],
  already: false,
  ...extra,
});

describe("reading an Apple Journal export", () => {
  it("trusts the heading's day over the file name's, which is in UTC", () => {
    expect(entryDay("2025-03-15_A.html", "Sunday, 16 March 2025")).toBe("2025-03-16");
    expect(entryDay("2025-03-15.html", "Saturday, 15 March 2025")).toBe("2025-03-15");
    expect(entryDay("2025-03-01.html", "Friday, February 28, 2025")).toBe("2025-02-28");
    expect(entryDay("2024-12-31.html", "mercredi 1 janvier 2025")).toBe("2025-01-01");
    expect(entryDay("2025-03-15.html", "")).toBe("2025-03-15");
    expect(entryDay("notes.html", "Sunday, 16 March 2025")).toBeNull();
  });

  it("estimates the mood from the feelings, and not from words it doesn't know", () => {
    expect(estimateMood(["Hopeful", "Calm"])).toBe("pleasant");
    expect(estimateMood(["Anxious", "Sad", "Indifferent"])).toBe("unpleasant");
    expect(estimateMood(["Calm", "Sad"])).toBe("neutral");
    expect(estimateMood(["Calm", "Happy", "Sad"])).toBe("slightly-pleasant");
    expect(estimateMood(["Indifferent"])).toBe("neutral");
    expect(estimateMood(["Triste"])).toBeNull();
    expect(estimateMood([])).toBeNull();
  });

  it("takes only the last part of a file's address", () => {
    expect(baseName("../Resources/A%20b.heic")).toBe("A b.heic");
    expect(baseName("../../etc/100%")).toBe("100%");
  });

  it("knows HEIC photos and their colours", () => {
    const file = (brand: string, rest = "") => new TextEncoder().encode(`\0\0\0\x18ftyp${brand}${rest}`);
    expect(isHeic(file("heic"))).toBe(true);
    expect(isHeic(file("heix"))).toBe(true);
    expect(isHeic(file("qt  "))).toBe(false);
    expect(isDisplayP3(file("heic", "\0D\0i\0s\0p\0l\0a\0y\0 \0P\x003"))).toBe(true);
    expect(isDisplayP3(file("heic", "sRGB"))).toBe(false);
  });
});

describe("making entries", () => {
  it("uses tags already in the journal, without repeats, and says what was left out", () => {
    const e = entryFrom(planned({ missing: 2, unsupported: ["audio recording"], places: [{ label: "Home" }, { label: "Park" }], extras: ["Workout: Walk"] }), [], ["video"], { moods: true, tags: true }, ["Family"]);
    expect(e.tags).toEqual(["Calm", "Family"]);
    expect(e.mood).toBe("pleasant");
    expect(e.location).toEqual({ label: "Home" });
    const text = JSON.stringify(e.body);
    for (const part of ["Workout: Walk", "Places: Home, Park", "2 photos or videos missing from the export, 1 photo or video that couldn't be read, audio recording."]) expect(text).toContain(part);
  });

  it("leaves mood and tags out when asked, and ends on a line to write on", () => {
    const e = entryFrom(planned({ blocks: [] }), [{ type: "photo" }], [], { moods: false, tags: false }, []);
    expect(e.tags).toEqual([]);
    expect(e.mood).toBeUndefined();
    expect((e.body as { content: { type: string }[] }).content.map((b) => b.type)).toEqual(["photo", "paragraph"]);
  });

  it("gives the same entry the same id in one journal only, and never overwrites", async () => {
    const [a, b] = [await vaultOf(), await vaultOf()];
    const id = await importedEntryId(a, "x");
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(await importedEntryId(a, "x")).toBe(id);
    expect(await importedEntryId(a, "y")).not.toBe(id);
    expect(await importedEntryId(b, "x")).not.toBe(id);
    const store = new FileEntryStore(new MemoryFs(), a);
    await store.create({ id, title: "First", body: {}, entryDate: "2025-03-16T06:30:00.000Z" });
    await expect(store.create({ id, title: "Second", body: {}, entryDate: "2025-03-16T06:30:00.000Z" })).rejects.toBeInstanceOf(EntryExistsError);
    expect((await store.get(id))!.title).toBe("First");
    a.lock();
    await expect(importedEntryId(a, "x")).rejects.toThrow("locked");
  });
});
