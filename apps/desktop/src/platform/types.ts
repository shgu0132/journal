import type { Bytes } from "@journal/crypto";
import type { SlotFilter, VaultFs, YubiKeyMode, YubiKeyResponder } from "@journal/vault";

export interface KeyAnswer {
  response: Bytes;
  credentialId?: Bytes;
}

/** Everything the UI needs from the host: the desktop app, a browser, or the dev demo. */
export interface Platform {
  kind: "tauri" | "web" | "demo";
  /** Folder to open at start without asking (the server's vault, in a browser). */
  defaultFolder?: string;
  /** Ask the user for a folder. Null if they cancel. */
  pickFolder(): Promise<string | null>;
  /** Point file access at `path` and return a filesystem rooted there. */
  openFolder(path: string): Promise<VaultFs>;
  closeFolder(): Promise<void>;
  yubikeyStatus(): Promise<{ otpPresent: boolean; fido2Supported: boolean }>;
  /** Create a FIDO2 credential with hmac-secret/PRF on the key; returns its id. */
  enrollFido2(label: string, pin?: string): Promise<Bytes>;
  /**
   * Set where no system dialog asks for the key's FIDO2 PIN (the Mac app): the
   * UI asks for it, and uses this responder instead of `responder`.
   */
  withFido2Pin?(pin: string): YubiKeyResponder;
  /** FIDO2 site new credentials are bound to (browser only; the desktop app uses its own). */
  fido2RpId?: string;
  /** Challenge-response keys need the desktop app. */
  supportsOtp: boolean;
  /** Replacing all keys from here would drop keys this device can't enroll (e.g. desktop keys in a browser). */
  canReplaceKeys: boolean;
  /** Which vault key slots this device can answer. */
  canUseSlot: SlotFilter;
  /** Answers vault challenges with whichever key is plugged in. */
  responder: YubiKeyResponder;
  /** Browsers only: whether the server has a newer version of the app, and moving to it (reloads the page). */
  updates?: { ready(): Promise<boolean>; load(): Promise<void> };
}

/** Errors from the YubiKey bridge. */
export class KeyError extends Error {
  readonly kind: string;
  constructor(kind: string, message: string) {
    super(message);
    this.name = "KeyError";
    this.kind = kind;
  }
}

/** Desktop app (and the dev demo): challenge-response keys, and FIDO2 credentials made by the app. */
export const desktopSlots: SlotFilter = (s) => s.mode === "otp-hmac-sha1" || !s.rpId;

export type { YubiKeyMode };
