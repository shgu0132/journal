import { useCallback, useEffect, useState } from "react";
import { readVaultHeader, type UnlockedVault, type VaultFs, type VaultHeader } from "@journal/vault";
import { loadPlatform, type Platform } from "./platform/index.ts";
import { OpenJournal } from "./journal/OpenJournal.tsx";
import { CreateVault } from "./screens/CreateVault.tsx";
import { Rekey, RecoveryUnlock, TotpGate, Unlock } from "./screens/Unlock.tsx";
import { Welcome } from "./screens/Welcome.tsx";
import { flushPendingSaves } from "./state/pending-saves.ts";
import { useAppUpdate } from "./state/useAppUpdate.ts";
import { useAutoLock } from "./state/useAutoLock.ts";

/** Only the folder path and a preference are remembered; never keys or content. */
const LAST_VAULT = "journal.lastVault";
const AUTO_LOCK = "journal.autoLockMinutes";

interface Folder {
  folder: string;
  fs: VaultFs;
}

type Stage =
  | { name: "loading" }
  | { name: "welcome"; error?: string }
  | { name: "create" }
  | ({ name: "unlock"; header: VaultHeader } & Folder)
  | ({ name: "recovery"; header: VaultHeader } & Folder)
  | ({ name: "rekey"; session: UnlockedVault; reason: "recovery" | "change"; mode: "replace" | "add" } & Folder)
  | ({ name: "totp"; session: UnlockedVault } & Folder)
  | ({ name: "home"; session: UnlockedVault } & Folder);

export function App() {
  const [platform, setPlatform] = useState<Platform | null>(null);
  const [stage, setStage] = useState<Stage>({ name: "loading" });
  const [autoLock, setAutoLock] = useState(() => Number(localStorage.getItem(AUTO_LOCK)) || 5);

  const openFolder = useCallback(
    async (p: Platform, folder: string): Promise<boolean> => {
      try {
        const fs = await p.openFolder(folder);
        const header = await readVaultHeader(fs);
        localStorage.setItem(LAST_VAULT, folder);
        setStage({ name: "unlock", folder, fs, header });
        return true;
      } catch (e) {
        setStage({ name: "welcome", error: e instanceof Error ? e.message : "That folder couldn't be opened." });
        return false;
      }
    },
    [],
  );

  useEffect(() => {
    loadPlatform()
      .then(async (p) => {
        setPlatform(p);
        const last = p.defaultFolder ?? localStorage.getItem(LAST_VAULT);
        if (!last || !(await openFolder(p, last))) setStage({ name: "welcome" });
      })
      .catch((e: Error) => setStage({ name: "welcome", error: e.message }));
  }, [openFolder]);

  const hasSession = stage.name === "home" || stage.name === "totp" || stage.name === "rekey";

  const lock = useCallback(async () => {
    if (!("session" in stage) || stage.session.locked) return;
    await flushPendingSaves();
    stage.session.lock();
    try {
      const header = await readVaultHeader(stage.fs);
      setStage({ name: "unlock", folder: stage.folder, fs: stage.fs, header });
    } catch {
      setStage({ name: "welcome" });
    }
  }, [stage]);

  useAutoLock(hasSession, autoLock, lock);
  const updateReady = useAppUpdate(platform, stage.name === "unlock" || stage.name === "welcome");

  // Don't leave keys in memory if the window is closed mid-session.
  useEffect(() => {
    if (!("session" in stage)) return;
    const s = stage.session;
    const onUnload = () => s.lock();
    window.addEventListener("pagehide", onUnload);
    return () => window.removeEventListener("pagehide", onUnload);
  }, [stage]);

  if (!platform || stage.name === "loading") {
    return stage.name === "welcome" ? <Welcome onCreate={() => {}} onOpen={() => {}} error={stage.error ?? null} /> : null;
  }

  const pickAndOpen = async () => {
    const folder = await platform.pickFolder();
    if (folder) await openFolder(platform, folder);
  };

  switch (stage.name) {
    case "welcome":
      return (
        <>
          {platform.kind === "demo" && <DemoBanner />}
          <Welcome onCreate={() => setStage({ name: "create" })} onOpen={pickAndOpen} error={stage.error ?? null} />
        </>
      );

    case "create":
      return (
        <CreateVault
          platform={platform}
          onCancel={() => setStage({ name: "welcome" })}
          onOpenExisting={(folder) => openFolder(platform, folder)}
          onDone={({ folder, fs, session }) => {
            localStorage.setItem(LAST_VAULT, folder);
            setStage({ name: "home", folder, fs, session });
          }}
        />
      );

    case "unlock":
      return (
        <Unlock
          platform={platform}
          folder={stage.folder}
          header={stage.header}
          onUnlocked={(session) => {
            const where = { folder: stage.folder, fs: stage.fs, session };
            setStage(session.header.totp ? { name: "totp", ...where } : { name: "home", ...where });
          }}
          onUseRecovery={() => setStage({ ...stage, name: "recovery" })}
          onSwitchFolder={pickAndOpen}
        />
      );

    case "recovery":
      return (
        <RecoveryUnlock
          header={stage.header}
          onBack={() => setStage({ ...stage, name: "unlock" })}
          onUnlocked={(session) => {
            // A browser, or a device with no key of its own yet, adds a key and keeps the others.
            const keyHere = session.header.slots.some((s) => s.kind === "password+yubikey" && platform.canUseSlot(s));
            const mode = platform.kind === "web" || !keyHere ? "add" : "replace";
            setStage({ name: "rekey", reason: "recovery", mode, folder: stage.folder, fs: stage.fs, session });
          }}
        />
      );

    case "rekey":
      return (
        <Rekey
          platform={platform}
          session={stage.session}
          fs={stage.fs}
          reason={stage.reason}
          mode={stage.mode}
          {...(stage.mode === "add" && platform.canReplaceKeys ? { onSwitchMode: () => setStage({ ...stage, mode: "replace" }) } : {})}
          onDone={() => setStage({ name: "home", folder: stage.folder, fs: stage.fs, session: stage.session })}
          {...(stage.reason === "change"
            ? { onCancel: () => setStage({ name: "home", folder: stage.folder, fs: stage.fs, session: stage.session }) }
            : {})}
        />
      );

    case "totp":
      return (
        <TotpGate
          session={stage.session}
          onPass={() => setStage({ ...stage, name: "home" })}
          onFail={lock}
        />
      );

    case "home":
      return (
        <OpenJournal
          platform={platform}
          session={stage.session}
          fs={stage.fs}
          updateReady={updateReady}
          autoLockMinutes={autoLock}
          onAutoLockChange={(m) => {
            setAutoLock(m);
            localStorage.setItem(AUTO_LOCK, String(m));
          }}
          onLock={lock}
          onChangeKeys={() =>
            setStage({ name: "rekey", reason: "change", mode: "replace", folder: stage.folder, fs: stage.fs, session: stage.session })
          }
        />
      );
  }
}

function DemoBanner() {
  return (
    <p className="bg-ink px-4 py-2 text-center text-step--1 text-mist">
      Browser preview: simulated YubiKeys, nothing is saved. Run the desktop app for the real thing.
    </p>
  );
}
