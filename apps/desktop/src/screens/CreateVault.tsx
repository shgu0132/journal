import { useMemo, useState } from "react";
import { newTotpSecret, randomBytes, totpUri, verifyTotp, base32Encode, type Bytes } from "@journal/crypto";
import {
  createVault,
  initVaultFolder,
  isVaultFolder,
  saveVaultHeader,
  setTotpSecret,
  type UnlockedVault,
  type VaultFs,
} from "@journal/vault";
import type { Platform } from "../platform/index.ts";
import { Button, Field, Notice, ScreenTitle } from "../ui/controls.tsx";
import { Qr } from "../ui/Qr.tsx";
import { Steps } from "../ui/Steps.tsx";
import { KeysEditor, PasswordFields, passwordReady, toEnrollments, type EnrolledKey } from "./shared.tsx";

const STEPS = ["Folder", "Password", "YubiKeys", "Recovery key", "Authenticator app"];

export interface Opened {
  folder: string;
  fs: VaultFs;
  session: UnlockedVault;
}

export function CreateVault({
  platform,
  onCancel,
  onOpenExisting,
  onDone,
}: {
  platform: Platform;
  onCancel: () => void;
  onOpenExisting: (folder: string) => void;
  onDone: (opened: Opened) => void;
}) {
  const [step, setStep] = useState(0);
  const [folder, setFolder] = useState<{ path: string; fs: VaultFs } | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const challenge = useMemo(() => randomBytes(32), []);
  const [keys, setKeys] = useState<EnrolledKey[]>([]);
  const [created, setCreated] = useState<{ session: UnlockedVault; recoveryKey: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function chooseFolder() {
    setError(null);
    const path = await platform.pickFolder();
    if (!path) return;
    const fs = await platform.openFolder(path);
    if (await isVaultFolder(fs)) {
      setError(null);
      setFolder(null);
      onOpenExisting(path);
      return;
    }
    setFolder({ path, fs });
  }

  async function create(oneKeyConfirmed = false) {
    if (!folder) return;
    if (keys.length === 1 && !oneKeyConfirmed) {
      setError("one-key");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createVault({ password, yubikeys: toEnrollments(keys), challenge });
      await initVaultFolder(folder.fs, result.session.header);
      setCreated(result);
      setPassword("");
      setConfirm("");
      setStep(3);
    } catch (e) {
      setError(e instanceof Error ? e.message : "The journal couldn't be created.");
    } finally {
      setBusy(false);
    }
  }

  const finish = () => created && folder && onDone({ folder: folder.path, fs: folder.fs, session: created.session });

  return (
    <div className="mx-auto grid min-h-full w-full max-w-5xl gap-8 px-6 py-10 md:grid-cols-[13rem_1fr] md:gap-14 md:py-16">
      <aside className="md:pt-3">
        <Steps steps={STEPS} current={step} />
      </aside>

      <main className="max-w-[34rem]">
        {step === 0 && (
          <>
            <ScreenTitle
              title="Where should your journal live?"
              lead="Pick an empty folder. Choose one inside OneDrive to reach your journal from your other devices; only encrypted files are stored there."
            />
            <div className="flex flex-col gap-5">
              {folder ? (
                <div className="rounded-lg border border-hair bg-sheet px-4 py-3">
                  <p className="text-step--1 text-quiet">Selected folder</p>
                  <p className="break-all font-medium">{folder.path}</p>
                </div>
              ) : null}
              {error && <Notice tone="alarm">{error}</Notice>}
              <div className="flex flex-wrap gap-3">
                <Button onClick={chooseFolder}>{folder ? "Choose a different folder" : "Choose folder"}</Button>
                <Button variant="primary" disabled={!folder} onClick={() => setStep(1)}>
                  Continue
                </Button>
              </div>
              <Button variant="link" className="self-start" onClick={onCancel}>
                Back
              </Button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <ScreenTitle title="Choose a password" lead="You'll type it, then touch your YubiKey, each time you open the journal." />
            <div className="flex flex-col gap-6">
              <PasswordFields value={password} onChange={setPassword} confirm={confirm} onConfirm={setConfirm} />
              <div className="flex flex-wrap gap-3">
                <Button onClick={() => setStep(0)}>Back</Button>
                <Button variant="primary" disabled={!passwordReady(password, confirm)} onClick={() => setStep(2)}>
                  Continue
                </Button>
              </div>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <ScreenTitle
              title="Add your YubiKeys"
              lead="Add your main key, then a backup key you keep somewhere safe. Either one, with your password, opens the journal."
            />
            <div className="flex flex-col gap-6">
              <KeysEditor platform={platform} challenge={challenge} keys={keys} onChange={setKeys} />
              {error === "one-key" ? (
                <Notice tone="alarm">
                  With only one key, losing it means you'll need your recovery key to get back in.{" "}
                  <Button variant="link" onClick={() => create(true)}>
                    Continue with one key
                  </Button>
                </Notice>
              ) : (
                error && <Notice tone="alarm">{error}</Notice>
              )}
              <div className="flex flex-wrap gap-3 border-t border-hair pt-6">
                <Button onClick={() => setStep(1)} disabled={busy}>
                  Back
                </Button>
                <Button variant="primary" disabled={keys.length === 0} busy={busy} onClick={() => create()}>
                  {busy ? "Creating journal…" : "Create journal"}
                </Button>
              </div>
            </div>
          </>
        )}

        {step === 3 && created && <RecoveryKeyStep recoveryKey={created.recoveryKey} onNext={() => setStep(4)} />}

        {step === 4 && created && folder && (
          <AuthenticatorSetup session={created.session} fs={folder.fs} onDone={finish} skipLabel="Skip for now" />
        )}
      </main>
    </div>
  );
}

/* ------------------------------------------------------------------------ */

function RecoveryKeyStep({ recoveryKey, onNext }: { recoveryKey: string; onNext: () => void }) {
  const groups = recoveryKey.split("-");
  const lastGroup = groups[groups.length - 1]!;
  const [check, setCheck] = useState("");
  const ok = check.trim().toUpperCase() === lastGroup;
  return (
    <>
      <ScreenTitle
        title="Write down your recovery key"
        lead="If you forget your password or lose your YubiKeys, this key is the only way back in. It won't be shown again."
      />
      <div className="flex flex-col gap-6">
        <p
          className="grid grid-cols-3 gap-x-4 gap-y-2 rounded-lg border border-hair bg-sheet px-5 py-4 font-serif text-step-1 tracking-wider tabular-nums sm:grid-cols-4"
          aria-label={`Recovery key: ${recoveryKey.split("").join(" ")}`}
        >
          {groups.map((g, i) => (
            <span key={i}>{g}</span>
          ))}
        </p>
        <Notice>Write it on paper or save it in a password manager. Don't keep it in the same folder as the journal.</Notice>
        <Field
          label="To confirm, type the last group"
          value={check}
          onChange={(e) => setCheck(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          maxLength={4}
          narrow
        />
        <div>
          <Button variant="primary" disabled={!ok} onClick={onNext}>
            I've stored it safely
          </Button>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------------ */

export function AuthenticatorSetup({
  session,
  fs,
  onDone,
  skipLabel,
}: {
  session: UnlockedVault;
  fs: VaultFs;
  onDone: () => void;
  skipLabel: string;
}) {
  const [secret, setSecret] = useState<Bytes | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (!secret) return;
    if (!(await verifyTotp(secret, code, new Date()))) {
      setError("That code doesn't match. Check the time on your phone and try the newest code.");
      return;
    }
    await saveVaultHeader(fs, await setTotpSecret(session, secret));
    onDone();
  }

  return (
    <>
      <ScreenTitle
        title="Add an authenticator app"
        lead="Optional. Google Authenticator adds a code prompt when you open the journal. Your YubiKey is what protects the files; the code is an extra check on this app."
      />
      {!secret ? (
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => setSecret(newTotpSecret())}>Set up Google Authenticator</Button>
          <Button variant="primary" onClick={onDone}>
            {skipLabel}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
            <Qr value={totpUri(secret, "journal")} label="QR code for your authenticator app" />
            <div className="text-step--1 text-quiet">
              <p>Scan this with Google Authenticator, or enter the key by hand:</p>
              <p className="mt-2 break-all font-serif text-step-0 text-ink">{base32Encode(secret).replace(/(.{4})/g, "$1 ").trim()}</p>
            </div>
          </div>
          <Field
            label="Code from the app"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            error={error}
            narrow
          />
          <div className="flex flex-wrap gap-3">
            <Button onClick={onDone}>{skipLabel}</Button>
            <Button variant="primary" disabled={code.replace(/\s/g, "").length !== 6} onClick={confirm}>
              Turn on code prompt
            </Button>
          </div>
        </div>
      )}
    </>
  );
}
