import { useState, type FormEvent } from "react";
import { fromBase64Url, verifyTotp } from "@journal/crypto";
import {
  UnlockError,
  TamperedHeaderError,
  getTotpSecret,
  addYubiKeySlots,
  replaceYubiKeySlots,
  saveVaultHeader,
  unlockWithRecoveryKey,
  unlockWithYubiKey,
  type UnlockedVault,
  type VaultFs,
  type VaultHeader,
} from "@journal/vault";
import type { Platform } from "../platform/index.ts";
import { Button, Field, Notice, ScreenTitle } from "../ui/controls.tsx";
import { KeyDisc } from "../ui/KeyDisc.tsx";
import { KeysEditor, MIN_PIN, PasswordFields, PinField, passwordReady, toEnrollments, type EnrolledKey } from "./shared.tsx";

function Frame({ children }: { children: React.ReactNode }) {
  return <main className="mx-auto flex min-h-full w-full max-w-[34rem] flex-col justify-center px-6 py-12">{children}</main>;
}

function folderName(path: string) {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/* ------------------------------------------------------------------------ */

export function Unlock({
  platform,
  folder,
  header,
  onUnlocked,
  onUseRecovery,
  onSwitchFolder,
}: {
  platform: Platform;
  folder: string;
  header: VaultHeader;
  onUnlocked: (session: UnlockedVault) => void;
  onUseRecovery: () => void;
  onSwitchFolder: () => void;
}) {
  const [password, setPassword] = useState("");
  const [waiting, setWaiting] = useState(false);
  const [pin, setPin] = useState("");
  const modesHere = header.slots.flatMap((s) => (s.kind === "password+yubikey" && platform.canUseSlot(s) ? [s.mode] : []));
  const hasKeyHere = modesHere.length > 0;
  const asksPin = platform.withFido2Pin !== undefined && modesHere.includes("fido2-hmac-secret");
  // With a challenge-response key as well, the PIN can stay empty.
  const needsPin = asksPin && !modesHere.includes("otp-hmac-sha1");
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setWaiting(true);
    setError(null);
    // Let the disc paint before the password hashing takes the thread.
    await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
    try {
      const responder = asksPin && platform.withFido2Pin ? platform.withFido2Pin(pin) : platform.responder;
      const session = await unlockWithYubiKey(header, password, responder, platform.canUseSlot);
      setPassword("");
      onUnlocked(session);
    } catch (err) {
      if (err instanceof TamperedHeaderError) {
        setError("This journal's settings file was changed outside the app, so it won't be opened. Restore vault.json from a backup.");
      } else if (err instanceof UnlockError) {
        setError(err.message === "Wrong password, YubiKey or recovery key" ? "Wrong password, or this YubiKey isn't one of yours." : err.message);
      } else {
        setError(err instanceof Error ? err.message : "The journal couldn't be opened.");
      }
      setPin(""); // never resend a wrong PIN
      setWaiting(false);
    }
  }

  return (
    <Frame>
      <ScreenTitle title="Welcome back" lead={<>Opening {folderName(folder)}.</>} />
      {!hasKeyHere && (
        <div className="mb-8">
          <Notice>
            No YubiKey is set up for {platform.kind === "web" ? "this browser" : "this app"} yet. Use your recovery key once to add it; your other keys
            keep working.
            <span className="mt-2 block">
              <Button variant="link" onClick={onUseRecovery}>
                Set up {platform.kind === "web" ? "this browser" : "this app"}
              </Button>
            </span>
          </Notice>
        </div>
      )}
      <form onSubmit={submit} className="flex flex-col gap-6">
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          disabled={waiting}
        />
        {asksPin && <PinField value={pin} onChange={setPin} disabled={waiting} />}
        <KeyDisc
          state={waiting ? "waiting" : error ? "failed" : "idle"}
          label={waiting ? "Touch your YubiKey when it blinks." : "Have your YubiKey plugged in."}
        />
        {error && <Notice tone="alarm">{error}</Notice>}
        <div>
          <Button type="submit" variant="primary" busy={waiting} disabled={password.length === 0 || (needsPin && pin.length < MIN_PIN)}>
            Unlock
          </Button>
        </div>
      </form>
      <div className="mt-10 flex flex-wrap gap-x-6 gap-y-2 border-t border-hair pt-6">
        <Button variant="link" onClick={onUseRecovery}>
          Use recovery key
        </Button>
        {platform.kind !== "web" && (
          <Button variant="link" onClick={onSwitchFolder}>
            Open a different journal
          </Button>
        )}
      </div>
    </Frame>
  );
}

/* ------------------------------------------------------------------------ */

export function RecoveryUnlock({
  header,
  onUnlocked,
  onBack,
}: {
  header: VaultHeader;
  onUnlocked: (session: UnlockedVault) => void;
  onBack: () => void;
}) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      onUnlocked(await unlockWithRecoveryKey(header, key));
    } catch (err) {
      setError(err instanceof TamperedHeaderError ? "This journal's settings file was changed outside the app." : "That recovery key doesn't open this journal.");
      setBusy(false);
    }
  }

  return (
    <Frame>
      <ScreenTitle title="Use your recovery key" lead="Then you'll set a new password and add your YubiKeys again." />
      <form onSubmit={submit} className="flex flex-col gap-6">
        <Field
          label="Recovery key"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          autoComplete="off"
          spellCheck={false}
          autoFocus
          hint="52 characters. Dashes, spaces and lowercase are fine."
          error={error}
        />
        <div className="flex flex-wrap gap-3">
          <Button onClick={onBack}>Back</Button>
          <Button type="submit" variant="primary" busy={busy} disabled={key.trim().length < 52}>
            Unlock
          </Button>
        </div>
      </form>
    </Frame>
  );
}

/* ------------------------------------------------------------------------ */

/** New password + keys: after a recovery unlock, or to change them from settings. */
export function Rekey({
  platform,
  session,
  fs,
  reason,
  mode = "replace",
  onSwitchMode,
  onDone,
  onCancel,
}: {
  platform: Platform;
  session: UnlockedVault;
  fs: VaultFs;
  reason: "recovery" | "change";
  /** "add" keeps the existing keys (setting up a browser); "replace" swaps them all. */
  mode?: "replace" | "add";
  onSwitchMode?: () => void;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [keys, setKeys] = useState<EnrolledKey[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const challenge = fromBase64Url(session.header.yubikeyChallenge);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const change = mode === "add" ? addYubiKeySlots : replaceYubiKeySlots;
      await saveVaultHeader(fs, await change(session, password, toEnrollments(keys)));
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save the new password and keys.");
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto w-full max-w-[34rem] px-6 py-12">
      <ScreenTitle
        title={mode === "add" ? "Add your YubiKey here" : reason === "recovery" ? "Set a new password and keys" : "Change password or keys"}
        lead={
          mode === "add"
            ? "Type your journal password, then add your YubiKey. Your desktop keys keep working."
            : "Your current keys stop working once you save. Add every key you want to keep, including your backup."
        }
      />
      <div className="flex flex-col gap-10">
        <PasswordFields
          value={password}
          onChange={setPassword}
          confirm={confirm}
          onConfirm={setConfirm}
          label={mode === "add" ? "Journal password" : "New password"}
        />
        <KeysEditor platform={platform} challenge={challenge} keys={keys} onChange={setKeys} />
        {error && <Notice tone="alarm">{error}</Notice>}
        {mode === "add" && onSwitchMode && (
          <p className="text-step--1 text-quiet">
            Forgot the password or lost every key?{" "}
            <Button variant="link" onClick={onSwitchMode}>
              Reset the password and all keys instead
            </Button>
          </p>
        )}
        <div className="flex flex-wrap gap-3 border-t border-hair pt-6">
          {onCancel && (
            <Button onClick={onCancel} disabled={busy}>
              Cancel
            </Button>
          )}
          <Button variant="primary" busy={busy} disabled={!passwordReady(password, confirm) || keys.length === 0} onClick={save}>
            Save password and keys
          </Button>
        </div>
      </div>
    </main>
  );
}

/* ------------------------------------------------------------------------ */

const MAX_CODE_ATTEMPTS = 5;

export function TotpGate({ session, onPass, onFail }: { session: UnlockedVault; onPass: () => void; onFail: () => void }) {
  const [code, setCode] = useState("");
  const [attempts, setAttempts] = useState(0);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    const secret = await getTotpSecret(session);
    if (!secret || (await verifyTotp(secret, code, new Date()))) {
      onPass();
      return;
    }
    const n = attempts + 1;
    if (n >= MAX_CODE_ATTEMPTS) {
      onFail();
      return;
    }
    setAttempts(n);
    setCode("");
    setError(`That code didn't match. ${MAX_CODE_ATTEMPTS - n} tries left before the journal locks.`);
  }

  return (
    <Frame>
      <ScreenTitle title="Enter your code" lead="Open Google Authenticator and type the 6-digit code for Journal." />
      <form onSubmit={submit} className="flex flex-col gap-6">
        <Field
          label="Code"
          inputMode="numeric"
          autoComplete="one-time-code"
          autoFocus
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          error={error}
          narrow
        />
        <div className="flex flex-wrap gap-3">
          <Button onClick={onFail}>Lock</Button>
          <Button type="submit" variant="primary" disabled={code.replace(/\s/g, "").length !== 6}>
            Continue
          </Button>
        </div>
      </form>
    </Frame>
  );
}
