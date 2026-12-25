import type { Bytes } from "@journal/crypto";

/** Length-prefix `data` and fill up to a multiple of `bucket` bytes, so file sizes say less. */
export function pad(data: Uint8Array, bucket: number): Bytes {
  const out = new Uint8Array(Math.ceil((data.length + 4) / bucket) * bucket);
  new DataView(out.buffer).setUint32(0, data.length);
  out.set(data, 4);
  return out;
}

/** Undo pad(). Null if the data is cut short. */
export function unpad(data: Uint8Array): Uint8Array | null {
  if (data.length < 4) return null;
  const len = new DataView(data.buffer, data.byteOffset, data.byteLength).getUint32(0);
  return len > data.length - 4 ? null : data.subarray(4, 4 + len);
}
