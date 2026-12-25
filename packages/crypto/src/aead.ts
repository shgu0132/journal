import { concat, fromBase64Url, randomBytes, toBase64Url, utf8, type Bytes } from "./bytes.ts";

/** AES-256-GCM ciphertext with its 96-bit nonce. Both are base64url for JSON storage. */
export interface Sealed {
  iv: string;
  ct: string;
}

export class DecryptionError extends Error {
  constructor(message = "Decryption failed: wrong key or tampered data") {
    super(message);
    this.name = "DecryptionError";
  }
}

async function importAesKey(rawKey: Uint8Array, usage: KeyUsage): Promise<CryptoKey> {
  if (rawKey.length !== 32) throw new Error("AES-256 key must be 32 bytes");
  return crypto.subtle.importKey("raw", concat(rawKey), "AES-GCM", false, [usage]);
}

/** Encrypt with a fresh random nonce. `aad` binds the ciphertext to its context (vault, entry id...). */
export async function seal(key: Uint8Array, plaintext: Uint8Array, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const k = await importAesKey(key, "encrypt");
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: utf8(aad), tagLength: 128 },
    k,
    concat(plaintext),
  );
  return { iv: toBase64Url(iv), ct: toBase64Url(new Uint8Array(ct)) };
}

export async function open(key: Uint8Array, sealed: Sealed, aad: string): Promise<Bytes> {
  let iv: Bytes;
  let ct: Bytes;
  try {
    iv = fromBase64Url(sealed.iv);
    ct = fromBase64Url(sealed.ct);
  } catch {
    throw new DecryptionError("Malformed ciphertext");
  }
  if (iv.length !== 12) throw new DecryptionError("Malformed ciphertext");
  const k = await importAesKey(key, "decrypt");
  try {
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv, additionalData: utf8(aad), tagLength: 128 }, k, ct);
    return new Uint8Array(pt);
  } catch {
    throw new DecryptionError();
  }
}

export async function hmacSha256(key: Uint8Array, data: Uint8Array): Promise<Bytes> {
  const k = await crypto.subtle.importKey("raw", concat(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, concat(data)));
}
