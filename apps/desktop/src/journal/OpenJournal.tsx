import { useEffect, useMemo, useState } from "react";
import {
  DeviceLocks,
  FileEntryStore,
  FileMediaStore,
  LOCK_HEARTBEAT_MS,
  newDeviceId,
  type DeviceLock,
  type UnlockedVault,
  type VaultFs,
} from "@journal/vault";
import type { Platform } from "../platform/index.ts";
import { ImportApple } from "../import/ImportApple.tsx";
import { Settings } from "../screens/Settings.tsx";
import { Journal } from "./Journal.tsx";
import { PhotoCache, PhotoProvider } from "./photos.tsx";
import { VideoLibrary } from "./video-library.ts";
import { VideoProvider } from "./videos.tsx";

const DEVICE_ID = "journal.deviceId";

function deviceId(): string {
  let id = localStorage.getItem(DEVICE_ID);
  if (!id || !/^[0-9a-f]{32}$/.test(id)) {
    id = newDeviceId();
    localStorage.setItem(DEVICE_ID, id);
  }
  return id;
}

function deviceLabel(platform: Platform): string {
  const ua = navigator.userAgent;
  const os = /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iPhone" : /Windows/.test(ua) ? "Windows" : /Mac/.test(ua) ? "Mac" : "Linux";
  return platform.kind === "tauri" ? `the ${os} desktop app` : `a browser on ${os}`;
}

/** The unlocked journal: entry storage, this device's lock file, and settings. */
export function OpenJournal({
  platform,
  session,
  fs,
  updateReady,
  autoLockMinutes,
  onAutoLockChange,
  onLock,
  onChangeKeys,
}: {
  platform: Platform;
  session: UnlockedVault;
  fs: VaultFs;
  updateReady: boolean;
  autoLockMinutes: number;
  onAutoLockChange: (m: number) => void;
  onLock: () => void;
  onChangeKeys: () => void;
}) {
  const store = useMemo(() => new FileEntryStore(fs, session), [fs, session]);
  const photos = useMemo(() => new PhotoCache(new FileMediaStore(fs, session)), [fs, session]);
  useEffect(() => () => photos.clear(), [photos]);
  const videos = useMemo(() => new VideoLibrary(photos.store), [photos]);
  const locks = useMemo(() => new DeviceLocks(fs, session, deviceId(), deviceLabel(platform)), [fs, session, platform]);
  const [others, setOthers] = useState<DeviceLock[]>([]);
  const [view, setView] = useState<"journal" | "settings" | "import">("journal");

  // Announce this device, keep the lock fresh, and watch for other devices.
  useEffect(() => {
    let live = true;
    const beat = async () => {
      try {
        await locks.heartbeat();
        const o = await locks.others();
        if (live) setOthers(o);
      } catch {
        // Folder briefly unreachable (sync, network): try again next beat.
      }
    };
    void beat();
    const timer = window.setInterval(beat, LOCK_HEARTBEAT_MS);
    const release = () => void locks.release().catch(() => {});
    window.addEventListener("pagehide", release);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [locks]);

  // One provider around both views, so a video goes on being stored while Settings is open.
  return (
    <VideoProvider library={videos}>
      {view === "import" ? (
        <ImportApple store={store} media={photos.store} session={session} onBack={() => setView("journal")} />
      ) : view === "settings" ? (
        <Settings
          session={session}
          fs={fs}
          autoLockMinutes={autoLockMinutes}
          onAutoLockChange={onAutoLockChange}
          onBack={() => setView("journal")}
          onImport={() => setView("import")}
          onChangeKeys={onChangeKeys}
          canChangeKeys={platform.canReplaceKeys}
        />
      ) : (
        <PhotoProvider cache={photos}>
          <Journal store={store} media={photos.store} vaultId={session.header.vaultId} otherDevices={others} updateReady={updateReady} onLock={onLock} onOpenSettings={() => setView("settings")} />
        </PhotoProvider>
      )}
    </VideoProvider>
  );
}
