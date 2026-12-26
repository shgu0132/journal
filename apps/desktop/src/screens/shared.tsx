import { useState } from "react";
import { constantTimeEqual, type Bytes } from "@journal/crypto";
import type { YubiKeyEnrollment, YubiKeyMode } from "@journal/vault";
import { KeyError, type Platform } from "../platform/index.ts";
import { Button, Field, Notice } from "../ui/controls.tsx";
import { KeyDisc, type DiscState } from "../ui/KeyDisc.tsx";

export const MIN_PASSWORD = 10;

/* ------------------------------------------------------------------------ */

export function PasswordFields({
  value,
  onChange,
  confirm,
  onConfirm,
  label = "Password",
}: {
  value: string;
  onChange: (v: string) => void;
  confirm: string;
  onConfirm: (v: string) => void;
  label?: string;
}) {
  const tooShort = value.length > 0 && value.length < MIN_PASSWORD;
  const mismatch = confirm.length > 0 && confirm !== value;
  return (
    <div className="flex flex-col gap-5">
      <Field
        label={label}
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        error={tooShort ? `Use at least ${MIN_PASSWORD} characters.` : null}
        hint="A few unrelated words is easy to remember and hard to guess. There is no way to reset it without your recovery key."
      />
      <Field
        label="Type it again"
        type="password"
        autoComplete="new-password"
        value={confirm}
        onChange={(e) => onConfirm(e.target.value)}
        error={mismatch ? "The two passwords don't match." : null}
      />
    </div>
  );
}

export const passwordReady = (pw: string, confirm: string) => pw.length >= MIN_PASSWORD && pw === confirm;

/* ------------------------------------------------------------------------ */

/** Shortest FIDO2 PIN a key accepts. */
export const MIN_PIN = 4;

export function PinField({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  return (
    <Field
      label="YubiKey PIN"
      type="password"
      autoComplete="off"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      hint="The key's own FIDO2 PIN, not your journal password. A key blocks its PIN after 8 wrong tries."
    />
  );
}

/** A key whose answer to the vault challenge was captured while plugged in. */
export interface EnrolledKey {
  label: string;
  mode: YubiKeyMode;
  credentialId?: Bytes;
  /** FIDO2 site (browser enrollments only). */
  rpId?: string;
  response: Bytes;
}

export function toEnrollments(keys: EnrolledKey[]): YubiKeyEnrollment[] {
  return keys.map((k) => ({
    label: k.label,
    mode: k.mode,
    ...(k.credentialId ? { credentialId: k.credentialId } : {}),
    ...(k.rpId ? { rpId: k.rpId } : {}),
    responder: { respond: async () => ({ response: k.response.slice() }) },
  }));
}

export function describeKeyError(e: unknown): string {
  if (e instanceof KeyError) return e.message;
  if (e instanceof Error) return e.message;
  return "Something went wrong talking to the YubiKey.";
}

const MODE_TEXT: Record<YubiKeyMode, { name: string; detail: string }> = {
  "fido2-hmac-secret": {
    name: "Security key (FIDO2)",
    detail: "Works out of the box. You'll be asked for the key's PIN and a touch.",
  },
  "otp-hmac-sha1": {
    name: "Challenge-response",
    detail: "Needs a one-time setup: ykman otp chalresp --generate 2. No PIN after that.",
  },
};

export function KeysEditor({
  platform,
  challenge,
  keys,
  onChange,
}: {
  platform: Platform;
  challenge: Bytes;
  keys: EnrolledKey[];
  onChange: (keys: EnrolledKey[]) => void;
}) {
  const [mode, setMode] = useState<YubiKeyMode>("fido2-hmac-secret");
  const [disc, setDisc] = useState<{ state: DiscState; text: string }>({
    state: "idle",
    text: keys.length === 0 ? "Plug in your main YubiKey." : "Plug in your backup YubiKey.",
  });
  const [error, setError] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const asksPin = mode === "fido2-hmac-secret" && platform.withFido2Pin !== undefined;
  const busy = disc.state === "waiting";
  const label = keys.length === 0 ? "Main key" : keys.length === 1 ? "Backup key" : `Key ${keys.length + 1}`;

  async function add() {
    setError(null);
    try {
      let credentialId: Bytes | undefined;
      if (mode === "fido2-hmac-secret") {
        setDisc({ state: "waiting", text: asksPin ? "Touch your YubiKey when it blinks." : "Enter the key's PIN if asked, then touch it." });
        credentialId = await platform.enrollFido2(label, asksPin ? pin : undefined);
        setDisc({ state: "waiting", text: "Touch it once more to confirm." });
      } else {
        setDisc({ state: "waiting", text: "Touch your YubiKey if it blinks." });
      }
      const responder = asksPin && platform.withFido2Pin ? platform.withFido2Pin(pin) : platform.responder;
      const { response } = await responder.respond({
        challenge,
        mode,
        credentialIds: credentialId ? [credentialId] : [],
      });
      if (keys.some((k) => k.mode === mode && constantTimeEqual(k.response, response))) {
        setDisc({ state: "failed", text: "That key is already added." });
        setError("Unplug it and plug in a different YubiKey.");
        return;
      }
      const rpId = mode === "fido2-hmac-secret" ? platform.fido2RpId : undefined;
      onChange([...keys, { label, mode, response, ...(credentialId ? { credentialId } : {}), ...(rpId ? { rpId } : {}) }]);
      setDisc({ state: "done", text: `${label} added. You can unplug it.` });
    } catch (e) {
      setDisc({ state: "failed", text: "The key wasn't added." });
      setError(describeKeyError(e));
    } finally {
      setPin(""); // never resend a wrong PIN, or one key's PIN to the next key
    }
  }

  return (
    <div className="flex flex-col gap-6">
      {keys.length > 0 && (
        <ul className="flex flex-col divide-y divide-hair rounded-lg border border-hair bg-sheet">
          {keys.map((k, i) => (
            <li key={i} className="flex items-center justify-between gap-3 px-4 py-3">
              <span>
                <span className="font-medium">{k.label}</span>
                <span className="block text-step--1 text-quiet">{MODE_TEXT[k.mode].name}</span>
              </span>
              <Button variant="link" onClick={() => onChange(keys.filter((_, j) => j !== i))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      )}

      <fieldset className="flex flex-col gap-2" disabled={busy}>
        <legend className="mb-2 font-medium">How should this key unlock the journal?</legend>
        {(Object.keys(MODE_TEXT) as YubiKeyMode[]).filter((m) => platform.supportsOtp || m !== "otp-hmac-sha1").map((m) => (
          <label
            key={m}
            className={`flex cursor-pointer gap-3 rounded-lg border px-4 py-3 ${mode === m ? "border-brass bg-sheet" : "border-hair"}`}
          >
            <input type="radio" name="key-mode" className="mt-1.5 accent-brass" checked={mode === m} onChange={() => setMode(m)} />
            <span>
              <span className="font-medium">{MODE_TEXT[m].name}</span>
              {m === "fido2-hmac-secret" && <span className="text-quiet"> (recommended)</span>}
              <span className="block text-step--1 text-quiet">{MODE_TEXT[m].detail}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {asksPin && <PinField value={pin} onChange={setPin} disabled={busy} />}
      <KeyDisc state={disc.state} label={disc.text} />
      {error && <Notice tone="alarm">{error}</Notice>}
      <div>
        <Button onClick={add} busy={busy} disabled={asksPin && pin.length < MIN_PIN}>
          Add {label.toLowerCase()}
        </Button>
      </div>
    </div>
  );
}
