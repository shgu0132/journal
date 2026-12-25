import { MemoryFs } from "@journal/vault";
import { FakeYubiKey } from "@journal/vault/testing";
import { desktopSlots, type Platform } from "./types.ts";

/**
 * In-browser preview for UI work (`npm run dev` without Tauri). Software
 * "YubiKeys" and an in-memory folder: nothing is saved and nothing is secure.
 * Only loaded in development builds.
 */
const folders = new Map<string, MemoryFs>();
// Lets UI test scripts plant files (e.g. a sync conflict copy). Dev builds only.
(window as unknown as { __demoFolders: typeof folders }).__demoFolders = folders;
const fido = new FakeYubiKey("fido2-hmac-secret");
const otp = new FakeYubiKey("otp-hmac-sha1");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const demoPlatform: Platform = {
  kind: "demo",
  supportsOtp: true,
  canReplaceKeys: true,
  canUseSlot: desktopSlots,
  async pickFolder() {
    return "Demo/OneDrive/Journal";
  },
  async openFolder(path) {
    let fs = folders.get(path);
    if (!fs) folders.set(path, (fs = new MemoryFs()));
    return fs;
  },
  async closeFolder() {},
  async yubikeyStatus() {
    return { otpPresent: true, fido2Supported: true };
  },
  async enrollFido2() {
    await wait(900);
    return fido.credentialId;
  },
  responder: {
    async respond(input) {
      await wait(900); // feel of a touch
      return input.mode === "fido2-hmac-secret" ? fido.respond(input) : otp.respond(input);
    },
  },
};
