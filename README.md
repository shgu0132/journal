# journal
Private Secure Journal for self-observation

Entries are encrypted on the device (AES-256-GCM, key unlocked by password + YubiKey)
and stored as one file per entry in a vault folder you choose (e.g. inside OneDrive).

## Layout
- `packages/crypto`: Argon2id, HKDF, AES-256-GCM, recovery keys
- `packages/vault`: vault.json header and key slots, encrypted entry files, filesystem adapters
- `packages/shared`: entry schema shared by every layer
- `apps/desktop`: React + Vite UI (wrapped by Tauri v2 for Windows/Mac/Linux)

## Commands
- `npm install`
- `npm test`: unit tests (Vitest)
- `npm run typecheck`
- `npm run dev`: UI in the browser at http://127.0.0.1:1420
- `npm run desktop`: the Tauri desktop app (needs Rust; on Windows also the MSVC build tools)
