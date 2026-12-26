import { useState } from "react";
import { saveVaultHeader, setTotpSecret, type UnlockedVault, type VaultFs } from "@journal/vault";
import { Button, Notice, ScreenTitle } from "../ui/controls.tsx";
import { AuthenticatorSetup } from "./CreateVault.tsx";

export const AUTO_LOCK_CHOICES = [1, 5, 15, 30] as const;

/** Password and keys, authenticator code, auto-lock, and importing. */
export function Settings({
  session,
  fs,
  autoLockMinutes,
  onAutoLockChange,
  onBack,
  onImport,
  onChangeKeys,
  canChangeKeys,
}: {
  session: UnlockedVault;
  fs: VaultFs;
  autoLockMinutes: number;
  onAutoLockChange: (m: number) => void;
  onBack: () => void;
  onImport: () => void;
  canChangeKeys: boolean;
  onChangeKeys: () => void;
}) {
  const [settingUpCode, setSettingUpCode] = useState(false);
  const [, force] = useState(0);
  const keyCount = session.header.slots.filter((s) => s.kind === "password+yubikey").length;
  const hasCode = Boolean(session.header.totp);

  if (settingUpCode) {
    return (
      <main className="mx-auto w-full max-w-[34rem] px-6 py-12">
        <AuthenticatorSetup session={session} fs={fs} skipLabel="Cancel" onDone={() => setSettingUpCode(false)} />
      </main>
    );
  }

  async function turnOffCode() {
    await saveVaultHeader(fs, await setTotpSecret(session, null));
    force((n) => n + 1);
  }

  return (
    <main className="mx-auto w-full max-w-[42rem] px-6 py-12">
      <div className="flex items-start justify-between gap-4">
        <ScreenTitle title="Settings" lead="How your journal is opened, when it locks itself, and bringing in entries from elsewhere." />
        <Button onClick={onBack}>Done</Button>
      </div>

      <section aria-labelledby="sec-keys" className="border-t border-hair py-6">
        <h2 id="sec-keys" className="font-serif text-step-1">
          Password and YubiKeys
        </h2>
        <p className="mt-1 text-quiet">
          {keyCount === 1 ? "One YubiKey can open this journal." : `${keyCount} YubiKeys can open this journal.`}
        </p>
        {keyCount === 1 && (
          <div className="mt-4">
            <Notice tone="alarm">Add a backup key so losing one doesn't lock you out.</Notice>
          </div>
        )}
        {canChangeKeys ? (
          <Button className="mt-4" onClick={onChangeKeys}>
            Change password or keys
          </Button>
        ) : (
          <p className="mt-4 text-step--1 text-quiet">Change your password or keys from the desktop app, which can enroll every kind of key.</p>
        )}
      </section>

      <section aria-labelledby="sec-code" className="border-t border-hair py-6">
        <h2 id="sec-code" className="font-serif text-step-1">
          Authenticator code
        </h2>
        <p className="mt-1 text-quiet">
          {hasCode ? "Google Authenticator code is asked for after your YubiKey." : "Off. Your YubiKey and password protect the journal."}
        </p>
        <Button className="mt-4" onClick={hasCode ? turnOffCode : () => setSettingUpCode(true)}>
          {hasCode ? "Turn off code prompt" : "Set up Google Authenticator"}
        </Button>
      </section>

      <section aria-labelledby="sec-lock" className="border-t border-hair py-6">
        <h2 id="sec-lock" className="font-serif text-step-1">
          Lock automatically
        </h2>
        <p className="mt-1 text-quiet">After this long without use. It also locks when it's been in the background for a minute.</p>
        <div className="mt-4 flex flex-wrap gap-2" role="radiogroup" aria-labelledby="sec-lock">
          {AUTO_LOCK_CHOICES.map((m) => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={autoLockMinutes === m}
              onClick={() => onAutoLockChange(m)}
              className={`min-h-11 rounded-lg border px-4 ${autoLockMinutes === m ? "border-brass bg-sheet font-medium" : "border-hair text-quiet hover:text-ink"}`}
            >
              {m === 1 ? "1 minute" : `${m} minutes`}
            </button>
          ))}
        </div>
      </section>

      <section aria-labelledby="sec-import" className="border-t border-hair py-6">
        <h2 id="sec-import" className="font-serif text-step-1">
          Import
        </h2>
        <p className="mt-1 text-quiet">Bring in the entries, photos and videos of an Apple Journal export. Best done on a computer.</p>
        <Button className="mt-4" onClick={onImport}>
          Import from Apple Journal
        </Button>
      </section>
    </main>
  );
}
