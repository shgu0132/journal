import { beforeEach, describe, expect, it, vi } from "vitest";
import { MIN_ARGON2 } from "@journal/crypto";
import { FileMediaStore, MemoryFs, VIDEO_PART_BYTES, createVault } from "@journal/vault";
import { FakeYubiKey } from "@journal/vault/testing";
import { VideoLibrary } from "./video-library.ts";

let fs: MemoryFs;
let store: FileMediaStore;
let lib: VideoLibrary;
const never = new AbortController().signal;

const movie = (size: number) => {
  const b = new Uint8Array(size).map((_, i) => (i * 31) % 251);
  b.set(new TextEncoder().encode("\0\0\0\x14ftypqt  "));
  return new File([b], "clip.mov");
};
const idle = () => vi.waitFor(() => expect(lib.uploads()).toEqual([]), 5000);

beforeEach(async () => {
  vi.stubGlobal("window", new EventTarget());
  fs = new MemoryFs();
  const { session } = await createVault({ password: "a long enough passphrase", yubikeys: [new FakeYubiKey().enrollment("k")], kdf: MIN_ARGON2 });
  store = new FileMediaStore(fs, session);
  lib = new VideoLibrary(store, 1);
});

describe("storing and opening videos", () => {
  it("cuts a video into pieces and puts it back together exactly", async () => {
    const file = movie(VIDEO_PART_BYTES * 2 + 12345);
    const v = lib.add(file);
    expect(v.parts).toHaveLength(3);
    expect(lib.local(v.parts[0]!)).toBe(file);
    await idle();
    expect(lib.local(v.parts[0]!)).toBeNull();
    const seen: number[] = [];
    const back = await lib.load(v, (p) => seen.push(p), never);
    expect(back.type).toBe("video/quicktime");
    expect(Buffer.from(await back.arrayBuffer()).equals(Buffer.from(await file.arrayBuffer()))).toBe(true);
    expect(seen.at(-1)).toBe(1);
  });

  it("rides out a brief failure, stops on a lasting one, and carries on where it was", async () => {
    const put = vi.spyOn(store, "putPart");
    put.mockRejectedValueOnce(new Error("blip"));
    let v = lib.add(movie(1000));
    await idle();
    expect(put).toHaveBeenCalledTimes(2);

    const real = FileMediaStore.prototype.putPart.bind(store);
    let down = true;
    put.mockReset().mockImplementation(async (id, b) => {
      if (down && id === v.parts[1]) throw new Error("Can't reach your PC.");
      return real(id, b);
    });
    v = lib.add(movie(VIDEO_PART_BYTES + 10));
    await vi.waitFor(() => expect(lib.uploads()[0]).toMatchObject({ progress: 0.5, error: "Can't reach your PC." }));
    down = false;
    lib.retry(v.parts[0]!);
    await idle();
    expect(put.mock.calls.filter(([id]) => id === v.parts[0])).toHaveLength(1);
    expect((await lib.load(v, () => {}, never)).size).toBe(VIDEO_PART_BYTES + 10);
  });

  it("stops when the video is removed or the journal locks", async () => {
    const v = lib.add(movie(VIDEO_PART_BYTES * 3));
    lib.cancel(v.parts[0]!);
    const w = lib.add(movie(VIDEO_PART_BYTES * 3));
    lib.close();
    await new Promise((r) => setTimeout(r, 300));
    expect(lib.uploads()).toEqual([]);
    const stored = await store.list();
    expect(stored).not.toContain(v.parts[2]);
    expect(stored).not.toContain(w.parts[2]);
  });

  it("refuses a video with a piece missing or left out", async () => {
    const v = lib.add(movie(VIDEO_PART_BYTES + 10));
    await idle();
    await expect(lib.load({ ...v, parts: v.parts.slice(0, 1) }, () => {}, never)).rejects.toThrow("damaged");
    await store.remove(v.parts[1]!);
    await expect(lib.load(v, () => {}, never)).rejects.toMatchObject({ kind: "missing" });
  });
});
