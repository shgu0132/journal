import { describe, expect, it } from "vitest";
import { MIN_ARGON2, newTotpSecret, totpCode } from "@journal/crypto";
import {
  MemoryFs,
  TamperedHeaderError,
  UnlockError,
  VaultFolderError,
  addYubiKeySlots,
  createVault,
  getTotpSecret,
  initVaultFolder,
  isVaultFolder,
  readVaultHeader,
  replaceYubiKeySlots,
  saveVaultHeader,
  setTotpSecret,
  unlockWithRecoveryKey,
  unlockWithYubiKey,
  type SlotFilter,
} from "./index.ts";
import { FakeYubiKey } from "./testing.ts";

const PW = "a long enough passphrase";
const NEW_PW = "an entirely new passphrase";

async function fresh() {
  const primary = new FakeYubiKey("fido2-hmac-secret");
  const backup = new FakeYubiKey("otp-hmac-sha1");
  const created = await createVault({
    password: PW,
    yubikeys: [primary.enrollment("Primary"), backup.enrollment("Backup")],
    kdf: MIN_ARGON2,
  });
  return { primary, backup, ...created };
}

describe("vault folder", () => {
  it("initialises, reads back, and refuses to overwrite", async () => {
    const { session } = await fresh();
    const fs = new MemoryFs();
    expect(await isVaultFolder(fs)).toBe(false);
    await expect(readVaultHeader(fs)).rejects.toBeInstanceOf(VaultFolderError);
    await initVaultFolder(fs, session.header);
    expect(await isVaultFolder(fs)).toBe(true);
    expect(await readVaultHeader(fs)).toEqual(session.header);
    await expect(initVaultFolder(fs, session.header)).rejects.toThrow(/already contains a journal/);
  });

  it("reports a damaged vault.json clearly", async () => {
    const fs = new MemoryFs();
    await fs.writeTextAtomic("vault.json", "{ nope");
    await expect(readVaultHeader(fs)).rejects.toThrow(/damaged/);
  });
});

describe("after a recovery unlock: new password and YubiKeys", () => {
  it("replaces the YubiKey slots, keeps the recovery key working", async () => {
    const { primary, recoveryKey, session } = await fresh();
    const fs = new MemoryFs();
    await initVaultFolder(fs, session.header);

    const recovered = await unlockWithRecoveryKey(await readVaultHeader(fs), recoveryKey);
    const replacement = new FakeYubiKey("fido2-hmac-secret");
    await saveVaultHeader(fs, await replaceYubiKeySlots(recovered, NEW_PW, [replacement.enrollment("New key")]));

    const h = await readVaultHeader(fs);
    expect(h.slots.map((s) => s.kind)).toEqual(["password+yubikey", "recovery"]);
    // New password + new key works; the old key and old password don't.
    expect((await unlockWithYubiKey(h, NEW_PW, replacement)).entryKey).toEqual(session.entryKey);
    await expect(unlockWithYubiKey(h, NEW_PW, primary)).rejects.toBeInstanceOf(UnlockError);
    await expect(unlockWithYubiKey(h, PW, replacement)).rejects.toBeInstanceOf(UnlockError);
    // The recovery key still opens it.
    expect((await unlockWithRecoveryKey(h, recoveryKey)).entryKey).toEqual(session.entryKey);
  });
});

describe("Google Authenticator gate", () => {
  it("stores the secret encrypted and returns it only after unlock", async () => {
    const { primary, session } = await fresh();
    expect(await getTotpSecret(session)).toBeNull();
    const secret = newTotpSecret();
    const header = await setTotpSecret(session, secret);
    expect(JSON.stringify(header)).not.toContain(Buffer.from(secret).toString("base64url"));

    const reopened = await unlockWithYubiKey(header, PW, primary);
    const got = await getTotpSecret(reopened);
    expect(got).toEqual(secret);
    const now = new Date();
    expect(await totpCode(got!, now)).toBe(await totpCode(secret, now));
  });

  it("can't be silently removed from vault.json", async () => {
    const { primary, session } = await fresh();
    const header = structuredClone(await setTotpSecret(session, newTotpSecret()));
    delete header.totp;
    await expect(unlockWithYubiKey(header, PW, primary)).rejects.toBeInstanceOf(TamperedHeaderError);
  });

  it("can be turned off", async () => {
    const { primary, session } = await fresh();
    await setTotpSecret(session, newTotpSecret());
    const header = await setTotpSecret(session, null);
    expect(header.totp).toBeUndefined();
    expect(await getTotpSecret(await unlockWithYubiKey(header, PW, primary))).toBeNull();
  });
});

describe("setup with responses collected up front", () => {
  it("uses the given challenge so keys can be swapped during setup", async () => {
    const { randomBytes } = await import("@journal/crypto");
    const challenge = randomBytes(32);
    const a = new FakeYubiKey();
    const b = new FakeYubiKey();
    // Capture each key's answer while it is "plugged in"...
    const captured = await Promise.all(
      [a, b].map(async (k) => {
        const { response } = await k.respond({ challenge, mode: k.mode, credentialIds: [] });
        return { label: "k", mode: k.mode, responder: { respond: async () => ({ response: response.slice() }) } };
      }),
    );
    // ...then build the vault from the captured answers.
    const { session } = await createVault({ password: PW, yubikeys: captured, challenge, kdf: MIN_ARGON2 });
    for (const k of [a, b]) {
      expect((await unlockWithYubiKey(session.header, PW, k)).entryKey).toEqual(session.entryKey);
    }
  });

  it("explains why when no key answers", async () => {
    const { primary, session } = await fresh();
    const cancelled = { respond: async () => Promise.reject(new Error("Cancelled.")) };
    await expect(unlockWithYubiKey(session.header, PW, cancelled)).rejects.toThrow("Cancelled.");
    void primary;
  });
});

describe("adding a browser's key alongside the desktop keys", () => {
  it("keeps every existing key and opens with either, filtered per device", async () => {
    const { primary, backup, recoveryKey, session } = await fresh();
    const browserKey = new FakeYubiKey("fido2-hmac-secret");
    const host = "lenovo.tail1234.ts.net";

    // In the browser: unlock with the recovery key, then add this site's key.
    const recovered = await unlockWithRecoveryKey(session.header, recoveryKey);
    const header = await addYubiKeySlots(recovered, PW, [{ ...browserKey.enrollment("Browser key"), rpId: host }]);
    expect(header.slots.map((s) => s.kind)).toEqual(["password+yubikey", "password+yubikey", "password+yubikey", "recovery"]);
    expect(header.slots.filter((s) => s.kind === "password+yubikey").map((s) => s.rpId)).toEqual([undefined, undefined, host]);

    const desktopOnly: SlotFilter = (s) => !s.rpId;
    const thisBrowser: SlotFilter = (s) => s.rpId === host;
    for (const k of [primary, backup]) {
      expect((await unlockWithYubiKey(header, PW, k, desktopOnly)).entryKey).toEqual(session.entryKey);
    }
    expect((await unlockWithYubiKey(header, PW, browserKey, thisBrowser)).entryKey).toEqual(session.entryKey);
    // The browser key isn't offered to the desktop, and vice versa.
    await expect(unlockWithYubiKey(header, PW, browserKey, desktopOnly)).rejects.toBeInstanceOf(UnlockError);
    await expect(unlockWithYubiKey(header, PW, primary, thisBrowser)).rejects.toBeInstanceOf(UnlockError);
  });

  it("says when no key is set up for this device", async () => {
    const { primary, session } = await fresh();
    await expect(unlockWithYubiKey(session.header, PW, primary, (s) => s.rpId === "elsewhere")).rejects.toThrow(
      /No YubiKey is set up for this device/,
    );
  });
});
