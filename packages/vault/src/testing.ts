import { hmacSha256, randomBytes, toBase64Url, type Bytes } from "@journal/crypto";
import type { YubiKeyMode, YubiKeyResponder } from "./header.ts";

/**
 * A software stand-in for a YubiKey, for tests and the dev preview only.
 * Like the real device it answers HMAC(secret, challenge) with a secret that
 * never leaves it. Not exported from the package index.
 */
export class FakeYubiKey implements YubiKeyResponder {
  readonly secret: Bytes = randomBytes(32);
  readonly credentialId: Bytes = randomBytes(16);
  readonly mode: YubiKeyMode;
  constructor(mode: YubiKeyMode = "otp-hmac-sha1") {
    this.mode = mode;
  }

  async respond(input: { challenge: Bytes; mode: YubiKeyMode; credentialIds: Bytes[] }) {
    if (input.mode !== this.mode) throw new Error("No key of this kind present");
    if (this.mode === "fido2-hmac-secret") {
      const mine = toBase64Url(this.credentialId);
      if (!input.credentialIds.some((c) => toBase64Url(c) === mine)) throw new Error("Credential not on this key");
      return { response: await hmacSha256(this.secret, input.challenge), credentialId: this.credentialId };
    }
    return { response: await hmacSha256(this.secret, input.challenge) };
  }

  enrollment(label: string) {
    return {
      label,
      mode: this.mode,
      responder: this,
      ...(this.mode === "fido2-hmac-secret" ? { credentialId: this.credentialId } : {}),
    };
  }
}

/** Responder for "no key plugged in". */
export const NoYubiKey: YubiKeyResponder = {
  async respond() {
    throw new Error("No YubiKey present");
  },
};
