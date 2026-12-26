import type { Bytes } from "@journal/crypto";
import type { VaultFs } from "@journal/vault";
import { loadUpdate, updateReady } from "./app-version.ts";
import { KeyError, type Platform } from "./types.ts";

/*
 * The journal in a browser, served by the tailnet server (apps/server).
 * Files go through its small API; all encryption happens here in the page.
 * The YubiKey is used through WebAuthn's PRF extension (FIDO2 hmac-secret),
 * with credentials bound to this site's Tailscale host name.
 */

const SERVER_FOLDER = "Journal on this PC";
const rpId = location.hostname;

class HttpFs implements VaultFs {
  private async call(method: string, url: string, body?: string): Promise<Response> {
    let res: Response;
    try {
      res = await fetch(url, {
        method,
        headers: { "X-Journal": "1", ...(body !== undefined ? { "Content-Type": "text/plain; charset=utf-8" } : {}) },
        ...(body !== undefined ? { body } : {}),
        credentials: "same-origin",
        cache: "no-store",
      });
    } catch {
      throw new Error("Can't reach your PC. Check that Tailscale is connected and the journal server is running.");
    }
    if (res.status === 404) throw Object.assign(new Error("Not found"), { code: "ENOENT" });
    if (res.status === 403) throw new Error("This tailnet account isn't allowed to open the journal.");
    if (res.status === 429) throw new Error("Too many requests. Wait a minute and try again.");
    if (!res.ok) throw new Error("The journal server couldn't read or write the vault folder.");
    return res;
  }
  private q(key: string, v: string) {
    return `${key}=${encodeURIComponent(v)}`;
  }
  async readText(path: string) {
    return (await this.call("GET", `/api/vault/file?${this.q("path", path)}`)).text();
  }
  async writeTextAtomic(path: string, text: string) {
    await this.call("PUT", `/api/vault/file?${this.q("path", path)}`, text);
  }
  async list(dir: string) {
    return ((await (await this.call("GET", `/api/vault/list?${this.q("dir", dir)}`)).json()) as { names: string[] }).names;
  }
  async remove(path: string) {
    await this.call("DELETE", `/api/vault/file?${this.q("path", path)}`);
  }
  async exists(path: string) {
    return ((await (await this.call("GET", `/api/vault/exists?${this.q("path", path)}`)).json()) as { exists: boolean }).exists;
  }
  async mkdirp(dir: string) {
    await this.call("PUT", `/api/vault/dir?${this.q("dir", dir)}`);
  }
}

const buf = (b: Uint8Array): ArrayBuffer => b.slice().buffer;
const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

function keyError(e: unknown): never {
  if (e instanceof KeyError) throw e;
  if (e instanceof DOMException && (e.name === "NotAllowedError" || e.name === "AbortError")) {
    throw new KeyError("cancelled", "Cancelled, or the key wasn't touched in time.");
  }
  if (e instanceof DOMException && e.name === "InvalidStateError") {
    throw new KeyError("invalid", "This key is already set up here.");
  }
  if (e instanceof DOMException && e.name === "SecurityError") {
    throw new KeyError("platform", "Security keys only work over the HTTPS Tailscale address.");
  }
  throw new KeyError("platform", e instanceof Error ? e.message : "The security key didn't respond.");
}

type PrfResults = { enabled?: boolean; results?: { first?: ArrayBuffer } };

export const webPlatform: Platform = {
  kind: "web",
  defaultFolder: SERVER_FOLDER,
  fido2RpId: rpId,
  supportsOtp: false,
  canReplaceKeys: false,
  updates: { ready: updateReady, load: loadUpdate },
  canUseSlot: (s) => s.mode === "fido2-hmac-secret" && s.rpId === rpId,

  async pickFolder() {
    return SERVER_FOLDER;
  },
  async openFolder() {
    return new HttpFs();
  },
  async closeFolder() {},

  async yubikeyStatus() {
    return { otpPresent: false, fido2Supported: "PublicKeyCredential" in window };
  },

  async enrollFido2(label: string): Promise<Bytes> {
    try {
      const cred = (await navigator.credentials.create({
        publicKey: {
          rp: { id: rpId, name: "Journal" },
          user: { id: random(16), name: `journal (${label})`, displayName: `Journal (${label})` },
          challenge: random(32),
          pubKeyCredParams: [
            { type: "public-key", alg: -7 },
            { type: "public-key", alg: -8 },
            { type: "public-key", alg: -257 },
          ],
          authenticatorSelection: { authenticatorAttachment: "cross-platform", residentKey: "discouraged", userVerification: "required" },
          attestation: "none",
          timeout: 120_000,
          extensions: { prf: {} } as AuthenticationExtensionsClientInputs,
        },
      })) as PublicKeyCredential | null;
      if (!cred) throw new KeyError("cancelled", "Cancelled.");
      const prf = (cred.getClientExtensionResults() as { prf?: PrfResults }).prf;
      if (prf && prf.enabled === false) {
        throw new KeyError("unsupported", "This key or browser can't derive a secret (WebAuthn PRF). Use a YubiKey 5 in Chrome or Edge.");
      }
      return new Uint8Array(cred.rawId);
    } catch (e) {
      keyError(e);
    }
  },

  responder: {
    async respond({ challenge, mode, credentialIds }) {
      if (mode !== "fido2-hmac-secret") {
        throw new KeyError("unsupported", "Challenge-response keys only work in the desktop app.");
      }
      try {
        const cred = (await navigator.credentials.get({
          publicKey: {
            rpId,
            challenge: random(32),
            allowCredentials: credentialIds.map((id) => ({ type: "public-key", id: buf(id), transports: ["usb", "nfc"] })),
            userVerification: "required",
            timeout: 120_000,
            extensions: { prf: { eval: { first: buf(challenge) } } } as AuthenticationExtensionsClientInputs,
          },
        })) as PublicKeyCredential | null;
        if (!cred) throw new KeyError("cancelled", "Cancelled.");
        const first = (cred.getClientExtensionResults() as { prf?: PrfResults }).prf?.results?.first;
        if (!first) throw new KeyError("unsupported", "The key didn't return a secret (WebAuthn PRF). Use a YubiKey 5 in Chrome or Edge.");
        return { response: new Uint8Array(first), credentialId: new Uint8Array(cred.rawId) };
      } catch (e) {
        keyError(e);
      }
    },
  },
};
