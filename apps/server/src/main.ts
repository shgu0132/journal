import { statSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "./app.ts";

/*
 * Start: JOURNAL_VAULT_DIR="C:\Users\you\OneDrive\Journal" npm run server
 *
 *   JOURNAL_VAULT_DIR        the vault folder (required)
 *   JOURNAL_TAILSCALE_USERS  comma-separated tailnet logins allowed in (recommended)
 *   JOURNAL_PORT             local port for `tailscale serve` to forward to (default 8787)
 */

const here = dirname(fileURLToPath(import.meta.url));
const vaultDir = process.env.JOURNAL_VAULT_DIR;
if (!vaultDir) {
  console.error("Set JOURNAL_VAULT_DIR to your journal folder (the one with vault.json).");
  process.exit(1);
}
try {
  if (!statSync(vaultDir).isDirectory()) throw new Error();
} catch {
  console.error(`JOURNAL_VAULT_DIR is not a folder: ${vaultDir}`);
  process.exit(1);
}

const allowedUsers = (process.env.JOURNAL_TAILSCALE_USERS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const port = Number(process.env.JOURNAL_PORT ?? 8787);

const app = await buildApp({
  vaultDir: resolve(vaultDir),
  webDir: resolve(here, "../../desktop/dist"),
  allowedUsers,
  logger: true,
});

// Loopback only. Tailscale serve is the way in from other devices.
await app.listen({ host: "127.0.0.1", port });
if (allowedUsers.length === 0) {
  app.log.warn("JOURNAL_TAILSCALE_USERS is not set: anyone on your tailnet who can reach this PC can load the journal page.");
}
app.log.info(`Vault folder: ${resolve(vaultDir)}`);
app.log.info(`Publish to your tailnet with: tailscale serve --bg --https=443 http://127.0.0.1:${port}`);
