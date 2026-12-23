# journal
Private Secure Journal for self-observation

Entries are encrypted on the device (AES-256-GCM, key unlocked by password + YubiKey)
and stored as one file per entry in a vault folder you choose (e.g. inside OneDrive).

## Layout
- `packages/crypto`: Argon2id, HKDF, AES-256-GCM, recovery keys
- `packages/vault`: vault.json header and key slots, encrypted entry files, filesystem adapters
- `packages/shared`: entry schema shared by every layer
- `apps/desktop`: React + Vite UI (wrapped by Tauri v2 for Windows/Mac/Linux; the same build runs in a browser)
- `apps/server`: tailnet vault server that serves the UI and stores encrypted files (no keys, no plaintext)

## Commands
- `npm install`
- `npm test`: unit tests (Vitest)
- `npm run typecheck`
- `npm run dev`: UI in the browser at http://127.0.0.1:1420
- `npm run desktop`: the Tauri desktop app (needs Rust; on Windows also the MSVC build tools)

## Open it from anywhere (Tailscale)
The browser does all the encryption; the server on your PC only stores encrypted files and listens on 127.0.0.1.

1. `npm run build`
2. Start the server (or use `apps/server/scripts/register-startup.ps1` to start it at sign-in):
   `$env:JOURNAL_VAULT_DIR="C:\path\to\Journal"; $env:JOURNAL_TAILSCALE_USERS="you@example.com"; npm run server`
3. Once: `tailscale serve --bg --https=443 http://127.0.0.1:8787`
4. Open `https://<pc-name>.<tailnet>.ts.net` on any device in your tailnet. The first time in each browser, choose
   "Set up this browser", enter your recovery key, then your password, and add your YubiKey (FIDO2).

## Tests
- `npm test`: unit and server integration tests (Vitest)
- `npm run smoke`: builds, then drives the real app in Chrome or Edge (browser over the server with a virtual YubiKey, and the interface at phone, tablet and desktop sizes). `SMOKE_SHOTS=./shots` keeps screenshots.
- Security model and known limits: [docs/threat-model.md](docs/threat-model.md)
