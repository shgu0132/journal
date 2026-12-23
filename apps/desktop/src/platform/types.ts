import type { Bytes } from "@journal/crypto";
import type { VaultFs, YubiKeyMode, YubiKeyResponder } from "@journal/vault";

export interface KeyAnswer {
  response: Bytes;
  credentialId?: Bytes;
}

/** Everything the UI needs from the host (Tauri shell, or the in-browser demo). */
export interface Platform {
  kind: "tauri" | "demo";
  /** Ask the user for a folder. Null if they cancel. */
  pickFolder(): Promise<string | null>;
  /** Point file access at `path` and return a filesystem rooted there. */
  openFolder(path: string): Promise<VaultFs>;
  closeFolder(): Promise<void>;
  yubikeyStatus(): Promise<{ otpPresent: boolean; fido2Supported: boolean }>;
  /** Create a FIDO2 credential with hmac-secret on the key; returns its id. */
  enrollFido2(label: string): Promise<Bytes>;
  /** Answers vault challenges with whichever key is plugged in. */
  responder: YubiKeyResponder;
}

/** Errors from the native YubiKey bridge. */
export class KeyError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message);
    this.name = "KeyError";
  }
}

export type { YubiKeyMode };
