import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import type { Bytes } from "@journal/crypto";
import type { VaultFs, YubiKeyResponder } from "@journal/vault";
import { KeyError, desktopSlots, type Platform } from "./types.ts";

const bytes = (a: number[]): Bytes => new Uint8Array(a);
const arr = (b: Uint8Array): number[] => Array.from(b);

/** Native errors arrive as { kind, message } (YubiKey) or a string (files). */
function rethrow(e: unknown): never {
  if (e && typeof e === "object" && "kind" in e && "message" in e) {
    throw new KeyError(String((e as { kind: unknown }).kind), String((e as { message: unknown }).message));
  }
  throw new Error(typeof e === "string" ? e : "Unexpected error");
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e) {
    rethrow(e);
  }
}

class TauriFs implements VaultFs {
  readText(path: string) {
    return call<string>("vault_read_text", { path });
  }
  writeTextAtomic(path: string, text: string) {
    return call<void>("vault_write_text_atomic", { path, text });
  }
  list(dir: string) {
    return call<string[]>("vault_list", { dir });
  }
  remove(path: string) {
    return call<void>("vault_remove", { path });
  }
  exists(path: string) {
    return call<boolean>("vault_exists", { path });
  }
  mkdirp(dir: string) {
    return call<void>("vault_mkdirp", { dir });
  }
}

function keyResponder(pin?: string): YubiKeyResponder {
  return {
    async respond({ challenge, mode, credentialIds }) {
      if (mode === "otp-hmac-sha1") {
        return { response: bytes(await call<number[]>("yubikey_otp_respond", { challenge: arr(challenge) })) };
      }
      const a = await call<{ response: number[]; credentialId: number[] }>("yubikey_fido2_respond", {
        challenge: arr(challenge),
        credentialIds: credentialIds.map(arr),
        pin,
      });
      return { response: bytes(a.response), credentialId: bytes(a.credentialId) };
    },
  };
}

const tauriPlatform: Platform = {
  kind: "tauri",
  supportsOtp: true,
  canReplaceKeys: true,
  canUseSlot: desktopSlots,
  async pickFolder() {
    const picked = await open({ directory: true, multiple: false, title: "Choose a folder for your journal" });
    return typeof picked === "string" ? picked : null;
  },
  async openFolder(path) {
    await call("vault_set_root", { path });
    return new TauriFs();
  },
  async closeFolder() {
    await call("vault_clear_root");
  },
  yubikeyStatus() {
    return call("yubikey_status");
  },
  async enrollFido2(label, pin) {
    return bytes(await call<number[]>("yubikey_fido2_enroll", { label, pin }));
  },
  responder: keyResponder(),
};

export async function loadTauriPlatform(): Promise<Platform> {
  const { fido2PinInApp } = await call<{ fido2PinInApp: boolean }>("yubikey_status");
  return fido2PinInApp ? { ...tauriPlatform, withFido2Pin: keyResponder } : tauriPlatform;
}
