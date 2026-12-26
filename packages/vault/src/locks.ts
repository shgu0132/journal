import { z } from "zod";
import { fromUtf8, hkdf, open, seal, utf8 } from "@journal/crypto";
import type { VaultFs } from "./fs.ts";
import { assertUnlocked, type UnlockedVault } from "./header.ts";

/* ----------------------------------------------------------------------------
 * locks/<deviceId>.lock: "this journal is open on device X". One file per
 * device, so two devices never write the same file (which would itself make
 * a sync conflict). Contents are encrypted: the device label is private.
 * A lock is a warning, not a mutex: sync is too slow for real locking.
 * ------------------------------------------------------------------------- */

export const LOCKS_DIR = "locks";
const LOCK_EXT = ".lock";
/** A device that hasn't refreshed its lock this long ago is treated as gone. */
export const LOCK_STALE_MS = 3 * 60_000;
/** How often an open device refreshes its lock. */
export const LOCK_HEARTBEAT_MS = 60_000;

const DEVICE_ID = /^[0-9a-f]{32}$/;

const LockSchema = z.object({
  deviceId: z.string().regex(DEVICE_ID),
  label: z.string().max(100),
  openedAt: z.iso.datetime(),
  heartbeatAt: z.iso.datetime(),
});
export type DeviceLock = z.infer<typeof LockSchema>;

export function newDeviceId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");
}

const lockPath = (deviceId: string) => `${LOCKS_DIR}/${deviceId}${LOCK_EXT}`;
const lockAad = (vaultId: string, deviceId: string) => `journal/v1/lock|${vaultId}|${deviceId}`;

async function lockKey(vault: UnlockedVault) {
  assertUnlocked(vault);
  return hkdf(vault.entryKey, new Uint8Array(0), "journal/v1/lock-key");
}

export class DeviceLocks {
  private openedAt: string | null = null;
  private readonly fs: VaultFs;
  private readonly vault: UnlockedVault;
  readonly deviceId: string;
  private readonly label: string;
  private readonly now: () => Date;

  constructor(fs: VaultFs, vault: UnlockedVault, deviceId: string, label: string, now: () => Date = () => new Date()) {
    if (!DEVICE_ID.test(deviceId)) throw new Error("Invalid device id");
    this.fs = fs;
    this.vault = vault;
    this.deviceId = deviceId;
    this.label = label;
    this.now = now;
  }

  /** Write or refresh this device's lock. */
  async heartbeat(): Promise<void> {
    const at = this.now().toISOString();
    this.openedAt ??= at;
    const lock: DeviceLock = { deviceId: this.deviceId, label: this.label, openedAt: this.openedAt, heartbeatAt: at };
    const key = await lockKey(this.vault);
    const sealed = await seal(key, utf8(JSON.stringify(lock)), lockAad(this.vault.header.vaultId, this.deviceId));
    await this.fs.mkdirp(LOCKS_DIR);
    await this.fs.writeTextAtomic(lockPath(this.deviceId), JSON.stringify(sealed) + "\n");
  }

  /** Remove this device's lock (on lock or close). */
  async release(): Promise<void> {
    await this.fs.remove(lockPath(this.deviceId));
    this.openedAt = null;
  }

  /** Other devices that have the journal open right now. */
  async others(): Promise<DeviceLock[]> {
    const key = await lockKey(this.vault);
    const out: DeviceLock[] = [];
    for (const name of await this.fs.list(LOCKS_DIR)) {
      if (!name.endsWith(LOCK_EXT)) continue;
      const id = name.slice(0, -LOCK_EXT.length);
      if (!DEVICE_ID.test(id) || id === this.deviceId) continue;
      try {
        const sealed = JSON.parse(await this.fs.readText(lockPath(id)));
        const lock = LockSchema.parse(JSON.parse(fromUtf8(await open(key, sealed, lockAad(this.vault.header.vaultId, id)))));
        if (lock.deviceId !== id) continue;
        if (this.now().getTime() - Date.parse(lock.heartbeatAt) < LOCK_STALE_MS) out.push(lock);
      } catch {
        // Unreadable or from another vault: ignore. It can't claim to be a live device.
      }
    }
    return out;
  }
}
