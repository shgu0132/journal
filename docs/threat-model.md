# Journal threat model

What the journal protects, from whom, and where the limits are. Written for v1: one user, a vault folder (often inside OneDrive), the desktop app, and optional browser access over Tailscale.

## What is protected

| Asset | Where it lives | Protection |
| --- | --- | --- |
| Entry text, titles, dates, tags, mood, place | `entries/<uuid>.jenc` | AES-256-GCM under a key derived from the vault's data key (DEK). The AAD binds each file to its vault and entry id. Text is padded to 1 KiB steps. |
| The data key (DEK) | `vault.json`, wrapped once per key slot | Each slot's key comes from Argon2id(password) combined with the YubiKey's response (HMAC-SHA1 challenge-response or FIDO2 hmac-secret/PRF). The recovery slot uses the 260-bit recovery key. |
| Vault settings (slots, KDF, TOTP) | `vault.json` | HMAC keyed from the DEK, checked before any session opens. |
| Photos and their previews | `media/<uuid>.jmed` | AES-256-GCM under their own key derived from the DEK, bound to the vault and photo id, padded to 16 KiB steps. |
| Videos | several `media/<uuid>.jmed` files of up to 4 MiB each | The same key and padding. The encrypted entry lists the pieces in order, so none can be left out, swapped or reordered unnoticed. |
| Who has the vault open | `locks/<device>.lock` | Encrypted with a key derived from the DEK. |
| Keys in use | Memory of the open app or tab only | Cleared on lock or auto-lock, and never written to disk. JavaScript can't guarantee memory is wiped. |

Not protected: how many entries there are, their rough sizes (in 1 KiB steps), and when files change. Anyone who can see the folder can see these.

## Who we defend against

1. **Someone with the vault files**: a cloud provider, someone who gets into your OneDrive account, a stolen backup, or a copied folder.
   - They get ciphertext only. Opening it needs the password **and** a YubiKey, or the recovery key.
   - Argon2id (64 MiB, 3 passes; the app refuses to open anything below 19 MiB and 2 passes) makes password guessing slow. Without the YubiKey's secret, guessing the password alone is useless.
2. **Someone on your tailnet or network** (another device or user on your tailnet, or anyone on the Wi-Fi):
   - Traffic is WireGuard plus HTTPS from `tailscale serve`.
   - The server listens on 127.0.0.1 only.
   - It answers only to its own Tailscale name and localhost, and only to the Tailscale logins in `JOURNAL_TAILSCALE_USERS`.
   - Even when allowed in, it only ever hands out ciphertext.
3. **A malicious website open in your browser**:
   - It can't call the vault API. The API needs an `X-Journal` header, so a cross-site call triggers a CORS preflight that is never answered.
   - Requests for any other host name are refused. This stops DNS rebinding, where a page points its own name at 127.0.0.1.
   - CSP keeps scripts to the app's own files, and journal content is never rendered as HTML.
4. **Someone who has tampered with the vault files**:
   - Changing `vault.json` (KDF cost, slots, TOTP, challenge) either breaks the unlock or fails the header MAC. It can't reveal or weaken the key.
   - A changed or moved entry file fails authentication and is shown as unreadable, never silently dropped.
5. **Someone at an unlocked, unattended PC**: auto-lock after 1–60 minutes; locking clears keys from memory.

## Out of scope (trusted)

- **The PC running the app or server.** Malware on it can read what you type, the unlocked journal in memory, and the app files the browser loads. It can also talk to the local server directly, past the Tailscale login check, though that still only yields ciphertext. In the browser, the server is trusted to deliver honest app code; a compromised server PC can serve code that steals the password.
- **The browser and webview themselves, and the YubiKey's firmware.**
- **Tailscale's identity.** We rely on `tailscale serve` stripping client-supplied `Tailscale-User-*` headers and adding the real ones.

## Known limits

1. **Rollback and deletion.**
   - Someone who can write to the vault folder can swap an entry file for an older valid copy of the same entry, or delete entries. The app can't tell.
   - Every file is authenticated on its own; there is no vault-wide manifest yet.
   - Mitigation: OneDrive version history and backups. A signed manifest is a future item.
2. **Changing the password or keys doesn't change the data key.**
   - Old credentials plus an old copy of `vault.json` still open current entries.
   - The recovery key stays valid through key changes and can't be replaced yet.
   - Treat a leaked recovery key as a full compromise until rotation (re-encrypting the vault under a new DEK) is built.
3. **Authenticator codes (TOTP) are a prompt, not encryption.** They gate the app, but anyone with the files and the real factors doesn't need them. The UI says so.
4. **Browser memory.** Keys and decrypted entries live in JavaScript memory while unlocked. Locking drops references but can't guarantee they're overwritten.
5. **Metadata.** File count, sizes (in 1 KiB steps for entries, 16 KiB for photos), and modification times are visible to the sync provider. Photos and videos are separate files in `media/`, so their number and rough length can be guessed.
6. **Deleted photos linger.** A photo's encrypted file is removed about a week after nothing uses it, the next time the journal is opened on a device that has noticed. OneDrive's recycle bin and version history may keep it longer.

## Hardening already in place

- A strict CSP in both the desktop app and the server (`script-src 'self' 'wasm-unsafe-eval'`, no inline scripts). The page can't be framed, and `freezePrototype` is on in Tauri.
- The Tauri shell exposes only folder access confined to the chosen vault folder (strict path checks), YubiKey calls, and the folder picker.
- Server file access is limited to `vault.json`, `entries/<name>`, `media/<uuid>.jmed` and `locks/<hex>.lock`, checked three ways (regex, no `..`, safe relative path). Writes are atomic.
- Links in entries are limited to `http`, `https` and `mailto`, and open nothing on click.
- Argon2id runs in a Web Worker. The password is handed over as bytes and wiped after use.
- Photos are redrawn before they're stored, which removes location and camera details. Only JPEG, PNG, WebP and GIF are accepted, checked by content. Pasted web pages can't add pictures from the internet.
- Videos are stored unchanged, including the place and time the camera wrote into them. That is encrypted like the rest, but it is in any copy saved out of the journal. A video is decrypted in memory only when it is played, and released when it leaves the screen. A browser may move large data from memory to its own temporary files.
- An Apple Journal export is read inside the page as inert data: its scripts don't run, nothing it links to is loaded, and only text, known styles, `http(s)` and `mailto` links, and checked photos and videos are taken. The export itself is plain text on the disk; the app asks for it to be deleted afterwards. An imported entry's id is an HMAC under a key from the DEK, so file names don't show what was imported.
- HEIC photos are decoded by libheif (WebAssembly) in a worker, under the same CSP, and then redrawn like other photos.
- Pending text is saved before the keys are wiped, and nothing can be encrypted after locking.
- Tests: unit tests (crypto, vault, journal logic), server integration tests (`fastify.inject`), and browser smoke tests (`npm run smoke`).

## Reporting a problem

This is a personal project. Open an issue in the repository, without vault files attached.
