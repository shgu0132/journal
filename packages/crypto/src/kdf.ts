import { argon2id } from "hash-wasm";
import { concat, randomBytes, utf8, type Bytes } from "./bytes.ts";

export interface Argon2Params {
  alg: "argon2id";
  /** Memory cost in KiB. */
  memoryKiB: number;
  iterations: number;
  parallelism: number;
}

/** Defaults: 64 MiB, 3 passes. Well above the OWASP 2025 minimum. */
export const DEFAULT_ARGON2: Argon2Params = {
  alg: "argon2id",
  memoryKiB: 64 * 1024,
  iterations: 3,
  parallelism: 1,
};

/**
 * Floor enforced on every vault we open. A tampered header can't lower the
 * cost below this to make offline guessing cheaper.
 */
export const MIN_ARGON2: Argon2Params = {
  alg: "argon2id",
  memoryKiB: 19 * 1024,
  iterations: 2,
  parallelism: 1,
};

export function assertArgon2Params(p: Argon2Params): void {
  if (p.alg !== "argon2id") throw new Error("Unsupported KDF");
  if (
    !Number.isInteger(p.memoryKiB) ||
    !Number.isInteger(p.iterations) ||
    !Number.isInteger(p.parallelism) ||
    p.memoryKiB < MIN_ARGON2.memoryKiB ||
    p.iterations < MIN_ARGON2.iterations ||
    p.parallelism < 1 ||
    p.memoryKiB > 4 * 1024 * 1024 ||
    p.iterations > 64 ||
    p.parallelism > 16
  ) {
    throw new Error("KDF parameters out of the allowed range");
  }
}

export async function argon2(password: string, salt: Uint8Array, params: Argon2Params): Promise<Bytes> {
  assertArgon2Params(params);
  if (salt.length < 16) throw new Error("Salt too short");
  const out = await argon2id({
    password: utf8(password.normalize("NFKC")),
    salt,
    iterations: params.iterations,
    parallelism: params.parallelism,
    memorySize: params.memoryKiB,
    hashLength: 32,
    outputType: "binary",
  });
  return new Uint8Array(out);
}

/** HKDF-SHA256 via WebCrypto. Returns `length` bytes. */
export async function hkdf(ikm: Uint8Array, salt: Uint8Array, info: string, length = 32): Promise<Bytes> {
  const key = await crypto.subtle.importKey("raw", concat(ikm), "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: concat(salt), info: utf8(info) },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

export function newSalt(): Bytes {
  return randomBytes(16);
}
