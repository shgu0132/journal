import { z } from "zod";
import {
  DEFAULT_ARGON2,
  argon2,
  concat,
  constantTimeEqual,
  fromBase64Url,
  hkdf,
  hmacSha256,
  newRecoveryKey,
  newSalt,
  open,
  parseRecoveryKey,
  randomBytes,
  seal,
  toBase64Url,
  utf8,
  wipe,
  type Argon2Params,
  type Bytes,
} from "@journal/crypto";
import { canonicalJson } from "./canonical.ts";

/* ----------------------------------------------------------------------------
 * vault.json: the only file that is not entry ciphertext. It holds no
 * plaintext journal data, only what's needed to unwrap the Data Encryption
 * Key (DEK) and an HMAC (keyed from the DEK) that detects tampering.
 * ------------------------------------------------------------------------- */

const b64 = z.string().regex(/^[A-Za-z0-9_-]+$/);
const SealedSchema = z.object({ iv: b64, ct: b64 });

/** How a hardware key turns the vault challenge into a secret. */
export const YUBIKEY_MODES = ["otp-hmac-sha1", "fido2-hmac-secret"] as const;
export type YubiKeyMode = (typeof YUBIKEY_MODES)[number];

const YubiKeySlotSchema = z.object({
  id: z.uuid(),
  kind: z.literal("password+yubikey"),
  label: z.string().min(1).max(100),
  mode: z.enum(YUBIKEY_MODES),
  /** FIDO2 credential id; absent for OTP-slot challenge-response. */
  credentialId: b64.optional(),
  /**
   * For FIDO2: the site the credential is bound to. Absent means the desktop
   * app; a browser slot holds its Tailscale host name (e.g. pc.tailnet.ts.net).
   */
  rpId: z.string().min(1).max(253).optional(),
  wrappedDek: SealedSchema,
});

const RecoverySlotSchema = z.object({
  id: z.uuid(),
  kind: z.literal("recovery"),
  wrappedDek: SealedSchema,
});

const SlotSchema = z.discriminatedUnion("kind", [YubiKeySlotSchema, RecoverySlotSchema]);

export const VaultHeaderSchema = z.object({
  format: z.literal("journal-vault"),
  version: z.literal(1),
  vaultId: z.uuid(),
  userId: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  kdf: z.object({
    alg: z.literal("argon2id"),
    memoryKiB: z.number().int(),
    iterations: z.number().int(),
    parallelism: z.number().int(),
    salt: b64,
  }),
  /**
   * Challenge sent to every enrolled YubiKey. Shared, so one touch unlocks
   * whichever key is plugged in; each key's own secret makes its response unique.
   */
  yubikeyChallenge: b64,
  slots: z.array(SlotSchema).min(1),
  /**
   * Optional Google Authenticator gate. The secret is encrypted with a key
   * derived from the DEK, so it's only checked after the crypto unlock: it
   * adds a prompt, not protection for copied files.
   */
  totp: z.object({ secret: SealedSchema }).optional(),
  mac: b64,
});

export type VaultHeader = z.infer<typeof VaultHeaderSchema>;
export type Slot = z.infer<typeof SlotSchema>;
export type YubiKeySlot = z.infer<typeof YubiKeySlotSchema>;

/**
 * The bridge to a physical YubiKey (implemented natively in the Tauri shell,
 * faked in tests). Given the vault challenge, return the key's response and,
 * for FIDO2, which credential answered.
 */
export interface YubiKeyResponder {
  respond(input: { challenge: Bytes; mode: YubiKeyMode; credentialIds: Bytes[] }): Promise<{
    response: Bytes;
    credentialId?: Bytes;
  }>;
}

export interface YubiKeyEnrollment {
  label: string;
  mode: YubiKeyMode;
  /** Required for fido2-hmac-secret. */
  credentialId?: Bytes;
  /** FIDO2 site the credential belongs to; omit for the desktop app. */
  rpId?: string;
  responder: YubiKeyResponder;
}

/** Which slots the current device can use (e.g. a browser can't use desktop credentials). */
export type SlotFilter = (slot: YubiKeySlot) => boolean;

/** In-memory keys of an unlocked vault. Call `lock()` when done. */
export interface UnlockedVault {
  header: VaultHeader;
  /** Key for entry files, derived from the DEK. */
  entryKey: Bytes;
  /** Key for photo files, derived from the DEK. */
  mediaKey: Bytes;
  /** True once lock() ran. The keys are all zeros from then on and must not be used. */
  readonly locked: boolean;
  lock(): void;
  /** Internal: DEK, kept to add or remove slots. */
  readonly dek: Bytes;
}

export class UnlockError extends Error {
  constructor(message = "Wrong password, YubiKey or recovery key") {
    super(message);
    this.name = "UnlockError";
  }
}

/** Thrown instead of encrypting with a wiped (all-zero) key. */
export class VaultLockedError extends Error {
  constructor() {
    super("The journal is locked.");
    this.name = "VaultLockedError";
  }
}

export function assertUnlocked(vault: { readonly locked: boolean }): void {
  if (vault.locked) throw new VaultLockedError();
}

export class TamperedHeaderError extends Error {
  constructor() {
    super("vault.json was modified outside the app");
    this.name = "TamperedHeaderError";
  }
}

const INFO = {
  kekYubi: "journal/v1/kek/password+yubikey/",
  kekRecovery: "journal/v1/kek/recovery/",
  entry: "journal/v1/entry-key",
  media: "journal/v1/media-key",
  mac: "journal/v1/header-mac",
  totp: "journal/v1/totp-key",
  importId: "journal/v1/import-id",
};

const totpAad = (vaultId: string) => `journal/v1/totp|${vaultId}`;

const slotAad = (vaultId: string, slotId: string) => `journal/v1/slot|${vaultId}|${slotId}`;

async function yubiKek(pwKey: Bytes, response: Bytes, salt: Bytes, slotId: string): Promise<Bytes> {
  if (response.length < 16) throw new Error("YubiKey response too short");
  return hkdf(concat(pwKey, response), salt, INFO.kekYubi + slotId);
}

async function recoveryKek(recovery: Bytes, salt: Bytes, slotId: string): Promise<Bytes> {
  return hkdf(recovery, salt, INFO.kekRecovery + slotId);
}

async function computeMac(dek: Bytes, header: Omit<VaultHeader, "mac">): Promise<string> {
  const macKey = await hkdf(dek, new Uint8Array(0), INFO.mac);
  return toBase64Url(await hmacSha256(macKey, utf8(canonicalJson(header))));
}

async function makeSession(header: VaultHeader, dek: Bytes): Promise<UnlockedVault> {
  const { mac, ...rest } = header;
  const expected = await computeMac(dek, rest);
  if (!constantTimeEqual(utf8(expected), utf8(mac))) {
    wipe(dek);
    throw new TamperedHeaderError();
  }
  const entryKey = await hkdf(dek, new Uint8Array(0), INFO.entry);
  const mediaKey = await hkdf(dek, new Uint8Array(0), INFO.media);
  let locked = false;
  return {
    header,
    entryKey,
    mediaKey,
    dek,
    get locked() {
      return locked;
    },
    lock() {
      locked = true;
      wipe(entryKey);
      wipe(mediaKey);
      wipe(dek);
    },
  };
}

/**
 * The id an imported entry gets, always the same for the same `identity`, so
 * importing twice can't make a second copy. Keyed, so file names in the
 * folder say nothing about what was imported, or that it was.
 */
export async function importedEntryId(vault: UnlockedVault, identity: string): Promise<string> {
  assertUnlocked(vault);
  const key = await hkdf(vault.dek, new Uint8Array(0), INFO.importId);
  const b = (await hmacSha256(key, utf8(identity))).slice(0, 16);
  wipe(key);
  b[6] = (b[6]! & 0x0f) | 0x40; // shaped like a random UUID
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

interface SlotContext {
  pwKey: Bytes;
  salt: Bytes;
  challenge: Bytes;
  vaultId: string;
  dek: Bytes;
}

async function buildYubiKeySlots(enrollments: YubiKeyEnrollment[], ctx: SlotContext): Promise<YubiKeySlot[]> {
  const slots: YubiKeySlot[] = [];
  for (const yk of enrollments) {
    if (yk.mode === "fido2-hmac-secret" && !yk.credentialId) {
      throw new Error("FIDO2 enrollment needs a credential id");
    }
    const { response } = await yk.responder.respond({
      challenge: ctx.challenge,
      mode: yk.mode,
      credentialIds: yk.credentialId ? [yk.credentialId] : [],
    });
    const id = crypto.randomUUID();
    const kek = await yubiKek(ctx.pwKey, response, ctx.salt, id);
    slots.push({
      id,
      kind: "password+yubikey",
      label: yk.label,
      mode: yk.mode,
      ...(yk.credentialId ? { credentialId: toBase64Url(yk.credentialId) } : {}),
      ...(yk.rpId ? { rpId: yk.rpId } : {}),
      wrappedDek: await seal(kek, ctx.dek, slotAad(ctx.vaultId, id)),
    });
    wipe(kek);
    wipe(response);
  }
  return slots;
}

export interface CreateVaultOptions {
  password: string;
  yubikeys: YubiKeyEnrollment[];
  kdf?: Argon2Params;
  /**
   * The vault's YubiKey challenge (32 random bytes). Pass one when the UI
   * collects each key's response up front, so the user can swap keys.
   */
  challenge?: Bytes;
  now?: Date;
}

export interface CreatedVault {
  session: UnlockedVault;
  /** Show once to the user; never stored. */
  recoveryKey: string;
}

/** Create a new vault header. The caller writes `session.header` to vault.json. */
export async function createVault(opts: CreateVaultOptions): Promise<CreatedVault> {
  if (opts.password.length < 10) throw new Error("Password must be at least 10 characters");
  if (opts.yubikeys.length < 1) throw new Error("Enroll at least one YubiKey");

  const kdf = opts.kdf ?? DEFAULT_ARGON2;
  const salt = newSalt();
  const challenge = opts.challenge ?? randomBytes(32);
  if (challenge.length !== 32) throw new Error("Challenge must be 32 bytes");
  const vaultId = crypto.randomUUID();
  const dek = randomBytes(32);
  const pwKey = await argon2(opts.password, salt, kdf);

  const slots: Slot[] = [];
  try {
    slots.push(...(await buildYubiKeySlots(opts.yubikeys, { pwKey, salt, challenge, vaultId, dek })));

    const recovery = newRecoveryKey();
    const recId = crypto.randomUUID();
    const rKek = await recoveryKek(recovery.bytes, salt, recId);
    slots.push({ id: recId, kind: "recovery", wrappedDek: await seal(rKek, dek, slotAad(vaultId, recId)) });
    wipe(rKek);
    wipe(recovery.bytes);

    const unsigned: Omit<VaultHeader, "mac"> = {
      format: "journal-vault",
      version: 1,
      vaultId,
      userId: crypto.randomUUID(),
      createdAt: (opts.now ?? new Date()).toISOString(),
      kdf: { ...kdf, salt: toBase64Url(salt) },
      yubikeyChallenge: toBase64Url(challenge),
      slots,
    };
    const header: VaultHeader = { ...unsigned, mac: await computeMac(dek, unsigned) };
    return { session: await makeSession(header, dek), recoveryKey: recovery.display };
  } finally {
    wipe(pwKey);
  }
}

/** Unlock with password + whichever enrolled YubiKey is present (one touch). */
export async function unlockWithYubiKey(
  header: VaultHeader,
  password: string,
  responder: YubiKeyResponder,
  usable: SlotFilter = () => true,
): Promise<UnlockedVault> {
  const ykSlots = header.slots.filter((s): s is YubiKeySlot => s.kind === "password+yubikey" && usable(s));
  if (ykSlots.length === 0) throw new UnlockError("No YubiKey is set up for this device yet.");
  const salt = fromBase64Url(header.kdf.salt);
  const pwKey = await argon2(password, salt, header.kdf);
  let responded = false;
  let lastProblem: unknown;
  try {
    // A vault may mix OTP and FIDO2 keys. Ask once per mode in use.
    for (const mode of YUBIKEY_MODES) {
      const candidates = ykSlots.filter((s) => s.mode === mode);
      if (candidates.length === 0) continue;
      let answer: { response: Bytes; credentialId?: Bytes };
      try {
        answer = await responder.respond({
          challenge: fromBase64Url(header.yubikeyChallenge),
          mode,
          credentialIds: candidates.flatMap((s) => (s.credentialId ? [fromBase64Url(s.credentialId)] : [])),
        });
      } catch (e) {
        lastProblem = e; // e.g. no key of this mode present, or cancelled
        continue;
      }
      responded = true;
      const answeredBy = answer.credentialId ? toBase64Url(answer.credentialId) : undefined;
      for (const slot of candidates) {
        if (answeredBy && slot.credentialId !== answeredBy) continue;
        const kek = await yubiKek(pwKey, answer.response, salt, slot.id);
        try {
          const dek = await open(kek, slot.wrappedDek, slotAad(header.vaultId, slot.id));
          return await makeSession(header, dek);
        } catch (e) {
          if (e instanceof TamperedHeaderError) throw e;
        } finally {
          wipe(kek);
        }
      }
      wipe(answer.response);
    }
  } finally {
    wipe(pwKey);
  }
  if (!responded && lastProblem) {
    // No key answered at all: say why (not plugged in, cancelled...).
    const message = (lastProblem as { message?: unknown }).message;
    throw new UnlockError(typeof message === "string" ? message : "No YubiKey answered");
  }
  throw new UnlockError();
}

/** Unlock with the recovery key, for when the password or all YubiKeys are lost. */
export async function unlockWithRecoveryKey(header: VaultHeader, recoveryKey: string): Promise<UnlockedVault> {
  let bytes: Bytes;
  try {
    bytes = parseRecoveryKey(recoveryKey);
  } catch (e) {
    throw new UnlockError((e as Error).message);
  }
  const salt = fromBase64Url(header.kdf.salt);
  try {
    for (const slot of header.slots) {
      if (slot.kind !== "recovery") continue;
      const kek = await recoveryKek(bytes, salt, slot.id);
      try {
        const dek = await open(kek, slot.wrappedDek, slotAad(header.vaultId, slot.id));
        return await makeSession(header, dek);
      } catch (e) {
        if (e instanceof TamperedHeaderError) throw e;
      } finally {
        wipe(kek);
      }
    }
  } finally {
    wipe(bytes);
  }
  throw new UnlockError();
}

export function parseHeader(json: string): VaultHeader {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new Error("vault.json is not valid JSON");
  }
  return VaultHeaderSchema.parse(raw);
}

export function serializeHeader(header: VaultHeader): string {
  return JSON.stringify(header, null, 2) + "\n";
}

/* ----------------------------------------------------------------------------
 * Changes to an unlocked vault. Each returns the new header and updates the
 * session; the caller persists it with saveVaultHeader().
 * ------------------------------------------------------------------------- */

async function resign(session: UnlockedVault, unsigned: Omit<VaultHeader, "mac">): Promise<VaultHeader> {
  assertUnlocked(session);
  const header: VaultHeader = { ...unsigned, mac: await computeMac(session.dek, unsigned) };
  session.header = header;
  return header;
}

function unsignedOf(header: VaultHeader): Omit<VaultHeader, "mac"> {
  const { mac: _mac, ...rest } = structuredClone(header);
  return rest;
}

/**
 * Set a (new) password and replace every YubiKey slot with `yubikeys`.
 * Used to change the password, add or remove keys, and after a recovery
 * unlock. The recovery slot is kept. Every key to keep must be present.
 */
export async function replaceYubiKeySlots(
  session: UnlockedVault,
  password: string,
  yubikeys: YubiKeyEnrollment[],
): Promise<VaultHeader> {
  if (password.length < 10) throw new Error("Password must be at least 10 characters");
  if (yubikeys.length < 1) throw new Error("Enroll at least one YubiKey");
  const h = unsignedOf(session.header);
  const salt = fromBase64Url(h.kdf.salt);
  const pwKey = await argon2(password, salt, h.kdf);
  try {
    const ykSlots = await buildYubiKeySlots(yubikeys, {
      pwKey,
      salt,
      challenge: fromBase64Url(h.yubikeyChallenge),
      vaultId: h.vaultId,
      dek: session.dek,
    });
    h.slots = [...ykSlots, ...h.slots.filter((s) => s.kind === "recovery")];
    return await resign(session, h);
  } finally {
    wipe(pwKey);
  }
}

/**
 * Add YubiKey slots and keep every existing one, e.g. to set up a browser
 * while the desktop keys keep working. The password can't be checked here
 * (that needs a key response), so the new slots open with whatever the user
 * typed; the UI asks for it twice.
 */
export async function addYubiKeySlots(
  session: UnlockedVault,
  password: string,
  yubikeys: YubiKeyEnrollment[],
): Promise<VaultHeader> {
  if (password.length < 10) throw new Error("Password must be at least 10 characters");
  if (yubikeys.length < 1) throw new Error("Enroll at least one YubiKey");
  const h = unsignedOf(session.header);
  const salt = fromBase64Url(h.kdf.salt);
  const pwKey = await argon2(password, salt, h.kdf);
  try {
    const added = await buildYubiKeySlots(yubikeys, {
      pwKey,
      salt,
      challenge: fromBase64Url(h.yubikeyChallenge),
      vaultId: h.vaultId,
      dek: session.dek,
    });
    const recovery = h.slots.filter((s) => s.kind === "recovery");
    const keys = h.slots.filter((s) => s.kind !== "recovery");
    h.slots = [...keys, ...added, ...recovery];
    return await resign(session, h);
  } finally {
    wipe(pwKey);
  }
}

async function totpKey(session: UnlockedVault): Promise<Bytes> {
  return hkdf(session.dek, new Uint8Array(0), INFO.totp);
}

/** Turn the Google Authenticator gate on (with `secret`) or off (null). */
export async function setTotpSecret(session: UnlockedVault, secret: Uint8Array | null): Promise<VaultHeader> {
  const h = unsignedOf(session.header);
  if (secret) {
    const key = await totpKey(session);
    h.totp = { secret: await seal(key, secret, totpAad(h.vaultId)) };
    wipe(key);
  } else {
    delete h.totp;
  }
  return resign(session, h);
}

/** The TOTP secret, or null if the gate is off. Only available after unlock. */
export async function getTotpSecret(session: UnlockedVault): Promise<Bytes | null> {
  const t = session.header.totp;
  if (!t) return null;
  const key = await totpKey(session);
  try {
    return await open(key, t.secret, totpAad(session.header.vaultId));
  } finally {
    wipe(key);
  }
}
