import { randomBytes, type Bytes } from "./bytes.ts";

// Crockford base32: no I, L, O, U, so codes are easy to read back and type.
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A 256-bit recovery key, displayed as 13 dash-separated groups of 4 characters. */
export function newRecoveryKey(): { bytes: Bytes; display: string } {
  const bytes = randomBytes(32);
  return { bytes, display: formatRecoveryKey(bytes) };
}

export function formatRecoveryKey(bytes: Uint8Array): string {
  if (bytes.length !== 32) throw new Error("Recovery key must be 32 bytes");
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out.match(/.{1,4}/g)!.join("-");
}

/** Accepts what a person types: any case, spaces or dashes, and O/I/L for 0/1/1. */
export function parseRecoveryKey(input: string): Bytes {
  const clean = input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (clean.length !== 52) throw new Error("Recovery key has the wrong length");
  const out = new Uint8Array(32);
  let bits = 0;
  let value = 0;
  let i = 0;
  for (const ch of clean) {
    const v = ALPHABET.indexOf(ch);
    if (v < 0) throw new Error("Recovery key contains an invalid character");
    value = (value << 5) | v;
    bits += 5;
    if (bits >= 8) {
      if (i < 32) out[i++] = (value >>> (bits - 8)) & 0xff;
      bits -= 8;
    }
    value &= (1 << bits) - 1;
  }
  if (value !== 0) throw new Error("Recovery key is not valid");
  return out;
}
