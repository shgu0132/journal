import { describe, expect, it } from "vitest";
import {
  DecryptionError,
  MIN_ARGON2,
  argon2,
  argon2InThread,
  constantTimeEqual,
  formatRecoveryKey,
  fromBase64Url,
  fromUtf8,
  hkdf,
  newRecoveryKey,
  newSalt,
  open,
  parseRecoveryKey,
  randomBytes,
  seal,
  setArgon2Backend,
  toBase64Url,
  utf8,
} from "./index.ts";

describe("base64url", () => {
  it("round-trips arbitrary bytes", () => {
    for (const len of [0, 1, 2, 3, 31, 32, 33, 1000]) {
      const b = randomBytes(len);
      expect(fromBase64Url(toBase64Url(b))).toEqual(b);
    }
  });
  it("rejects non-base64url input", () => {
    expect(() => fromBase64Url("abc+/=")).toThrow();
  });
});

describe("AES-256-GCM seal/open", () => {
  const key = randomBytes(32);

  it("round-trips", async () => {
    const s = await seal(key, utf8("dear diary"), "ctx");
    expect(fromUtf8(await open(key, s, "ctx"))).toBe("dear diary");
  });

  it("uses a fresh nonce every time", async () => {
    const a = await seal(key, utf8("same"), "ctx");
    const b = await seal(key, utf8("same"), "ctx");
    expect(a.iv).not.toBe(b.iv);
    expect(a.ct).not.toBe(b.ct);
  });

  it("fails with the wrong key", async () => {
    const s = await seal(key, utf8("x"), "ctx");
    await expect(open(randomBytes(32), s, "ctx")).rejects.toBeInstanceOf(DecryptionError);
  });

  it("fails when the context (AAD) differs, so files can't be swapped", async () => {
    const s = await seal(key, utf8("x"), "entry-a");
    await expect(open(key, s, "entry-b")).rejects.toBeInstanceOf(DecryptionError);
  });

  it("fails when the ciphertext is tampered with", async () => {
    const s = await seal(key, utf8("hello world"), "ctx");
    const ct = fromBase64Url(s.ct);
    ct[0]! ^= 1;
    await expect(open(key, { iv: s.iv, ct: toBase64Url(ct) }, "ctx")).rejects.toBeInstanceOf(DecryptionError);
  });

  it("rejects keys that are not 256-bit", async () => {
    await expect(seal(randomBytes(16), utf8("x"), "ctx")).rejects.toThrow();
  });
});

describe("argon2id", () => {
  it("is deterministic for the same password and salt, and differs otherwise", async () => {
    const salt = newSalt();
    const a = await argon2("correct horse", salt, MIN_ARGON2);
    const b = await argon2("correct horse", salt, MIN_ARGON2);
    const c = await argon2("correct horsf", salt, MIN_ARGON2);
    expect(a).toHaveLength(32);
    expect(constantTimeEqual(a, b)).toBe(true);
    expect(constantTimeEqual(a, c)).toBe(false);
  });

  it("refuses parameters below the floor (a tampered header)", async () => {
    await expect(argon2("pw", newSalt(), { ...MIN_ARGON2, memoryKiB: 1024 })).rejects.toThrow(/out of the allowed range/);
    await expect(argon2("pw", newSalt(), { ...MIN_ARGON2, iterations: 1 })).rejects.toThrow();
  });

  it("runs on a swapped-in backend (the app's worker), checking its input and output", async () => {
    const seen: Uint8Array[] = [];
    setArgon2Backend(async (pw, salt, params) => {
      seen.push(pw);
      return argon2InThread(pw, salt, params);
    });
    try {
      const salt = newSalt();
      // "ﬁ" (one ligature character) normalizes to "fi" before hashing.
      const viaBackend = await argon2("\uFB01ne", salt, MIN_ARGON2);
      expect(seen[0]).toEqual(utf8("fine"));
      setArgon2Backend(null);
      expect(constantTimeEqual(viaBackend, await argon2("fine", salt, MIN_ARGON2))).toBe(true);

      setArgon2Backend(async () => new Uint8Array(16));
      await expect(argon2("pw", salt, MIN_ARGON2)).rejects.toThrow(/wrong length/);
      await expect(argon2("pw", salt, { ...MIN_ARGON2, iterations: 1 })).rejects.toThrow(/allowed range/);
    } finally {
      setArgon2Backend(null);
    }
  });
});

describe("hkdf", () => {
  it("separates keys by info label", async () => {
    const ikm = randomBytes(32);
    const salt = randomBytes(16);
    const a = await hkdf(ikm, salt, "a");
    const b = await hkdf(ikm, salt, "b");
    expect(constantTimeEqual(a, b)).toBe(false);
    expect(constantTimeEqual(a, await hkdf(ikm, salt, "a"))).toBe(true);
  });
});

describe("recovery key", () => {
  it("formats as 13 groups of 4 and round-trips", () => {
    const { bytes, display } = newRecoveryKey();
    expect(display).toMatch(/^([0-9A-HJKMNP-TV-Z]{4}-){12}[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(parseRecoveryKey(display)).toEqual(bytes);
  });

  it("tolerates lowercase, spaces and look-alike letters", () => {
    const bytes = new Uint8Array(32).fill(0);
    const display = formatRecoveryKey(bytes); // all zeros
    const typed = display.toLowerCase().replace(/0/g, "o").replace(/-/g, " ");
    expect(parseRecoveryKey(typed)).toEqual(bytes);
  });

  it("rejects wrong length or characters", () => {
    expect(() => parseRecoveryKey("ABCD-EFGH")).toThrow(/length/);
    expect(() => parseRecoveryKey("U".repeat(52))).toThrow(/invalid character/);
  });
});

describe("TOTP (RFC 6238)", async () => {
  const { base32Decode, base32Encode, totpCode, verifyTotp, totpUri } = await import("./totp.ts");
  // RFC 6238 appendix B test secret (SHA-1).
  const secret = utf8("12345678901234567890");

  it.each([
    [59, "287082"],
    [1111111109, "081804"],
    [1234567890, "005924"],
    [2000000000, "279037"],
  ])("matches the RFC test vector at t=%i", async (t, code) => {
    expect(await totpCode(secret, new Date(t * 1000))).toBe(code);
  });

  it("accepts one step of clock drift but not two", async () => {
    const now = new Date(1_700_000_000_000);
    const prev = await totpCode(secret, new Date(now.getTime() - 30_000));
    const old = await totpCode(secret, new Date(now.getTime() - 90_000));
    expect(await verifyTotp(secret, prev, now)).toBe(true);
    expect(await verifyTotp(secret, old, now)).toBe(false);
    expect(await verifyTotp(secret, "12345", now)).toBe(false);
  });

  it("base32 round-trips and builds an otpauth URI", () => {
    const s = randomBytes(20);
    expect(base32Decode(base32Encode(s))).toEqual(s);
    expect(base32Encode(utf8("foobar"))).toBe("MZXW6YTBOI");
    expect(totpUri(s, "me")).toMatch(/^otpauth:\/\/totp\/Journal%3Ame\?secret=[A-Z2-7]+&issuer=Journal/);
  });
});
