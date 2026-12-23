import { useEffect, useRef, useState } from "react";
import type { Entry } from "@journal/shared";
import { EntryConflictError, type EntryStore } from "@journal/vault";
import { Button, Notice } from "../ui/controls.tsx";
import { docToText, textToDoc } from "./doc.ts";

const AUTOSAVE_MS = 1200;

/** "2026-12-23" for a date input, in local time. */
function toDateInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Midday local time, so the day never shifts across time zones. */
function fromDateInput(value: string): string {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 12).toISOString();
}

interface Draft {
  title: string;
  text: string;
  date: string;
}

const draftOf = (e: Entry | null): Draft =>
  e ? { title: e.title, text: docToText(e.body), date: toDateInput(e.entryDate) } : { title: "", text: "", date: toDateInput(new Date().toISOString()) };

type SaveState = { kind: "idle" | "saving" | "saved" } | { kind: "error"; message: string } | { kind: "conflict"; onDisk: Entry | null };

/**
 * Plain-text editor for milestone 3 (the rich editor replaces it in milestone 4).
 *
 * One instance edits one entry: the parent gives each opened entry its own
 * `key`, so state never leaks between entries. `entry` null means a new entry,
 * created on its first save so an abandoned blank page leaves no file. Pending
 * text is saved when the editor closes, even if another entry is opened.
 */
export function EntryEditor({
  store,
  entry,
  onSaved,
  onDeleted,
  onBack,
}: {
  store: EntryStore;
  entry: Entry | null;
  onSaved: (e: Entry) => void;
  onDeleted: (id: string) => void;
  onBack: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(entry));
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const base = useRef<Entry | null>(entry);
  const draftRef = useRef(draft);
  const dirty = useRef(false);
  const blocked = useRef(false); // waiting for the user to settle a conflict
  const chain = useRef<Promise<void>>(Promise.resolve());
  const callbacks = useRef({ onSaved });
  callbacks.current = { onSaved };

  /** Queue a save of the latest text. Saves run one at a time, in order. */
  function save(): Promise<void> {
    chain.current = chain.current.then(async () => {
      if (!dirty.current || blocked.current) return;
      const d = draftRef.current;
      if (!base.current && !d.title.trim() && !d.text.trim()) return;
      dirty.current = false;
      setState({ kind: "saving" });
      try {
        const fields = { title: d.title, body: textToDoc(d.text), entryDate: fromDateInput(d.date) };
        const saved = base.current ? await store.save({ ...base.current, ...fields }) : await store.create(fields);
        base.current = saved;
        callbacks.current.onSaved(saved);
        setState(dirty.current ? { kind: "idle" } : { kind: "saved" });
      } catch (e) {
        dirty.current = true;
        if (e instanceof EntryConflictError) {
          blocked.current = true;
          setState({ kind: "conflict", onDisk: e.onDisk });
        } else {
          setState({ kind: "error", message: e instanceof Error ? e.message : "Couldn't save." });
        }
      }
    });
    return chain.current;
  }

  // Autosave shortly after typing stops.
  useEffect(() => {
    if (!dirty.current) return;
    const t = window.setTimeout(save, AUTOSAVE_MS);
    return () => window.clearTimeout(t);
  }, [draft]); // eslint-disable-line react-hooks/exhaustive-deps

  // Closing the editor (another entry opened, back, lock) saves what's pending.
  useEffect(() => () => void save(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (patch: Partial<Draft>) => {
    dirty.current = true;
    draftRef.current = { ...draftRef.current, ...patch };
    setDraft(draftRef.current);
  };

  async function keepMine(onDisk: Entry | null) {
    // Save over the other version (or re-create the entry if it was deleted).
    base.current = onDisk ? { ...base.current!, version: onDisk.version } : null;
    blocked.current = false;
    dirty.current = true;
    await save();
  }

  function takeTheirs(onDisk: Entry | null) {
    blocked.current = false;
    dirty.current = false;
    if (!onDisk) {
      onDeleted(base.current!.id);
      return;
    }
    base.current = onDisk;
    draftRef.current = draftOf(onDisk);
    setDraft(draftRef.current);
    onSaved(onDisk);
    setState({ kind: "idle" });
  }

  async function remove() {
    await chain.current;
    const e = base.current;
    dirty.current = false;
    if (!e) return onBack();
    try {
      await store.delete(e.id, e.version);
      onDeleted(e.id);
    } catch (err) {
      setConfirmDelete(false);
      if (err instanceof EntryConflictError) {
        blocked.current = true;
        setState({ kind: "conflict", onDisk: err.onDisk });
      } else setState({ kind: "error", message: "Couldn't delete." });
    }
  }

  const status = state.kind === "saving" ? "Saving…" : state.kind === "saved" ? "Saved" : !base.current ? "New entry" : "";

  return (
    <article className="flex min-h-full flex-col">
      <div className="flex min-h-12 items-center justify-between gap-3 border-b border-hair px-5 py-2 md:px-10">
        <Button variant="link" className="md:hidden" onClick={onBack}>
          All entries
        </Button>
        <p className="text-step--1 text-quiet" aria-live="polite">
          {status}
        </p>
        <div className="flex items-center gap-4">
          {confirmDelete ? (
            <>
              <span className="text-step--1">Delete this entry?</span>
              <Button variant="link" onClick={() => setConfirmDelete(false)}>
                Cancel
              </Button>
              <Button variant="link" className="text-alarm" onClick={remove}>
                Delete
              </Button>
            </>
          ) : (
            <Button variant="link" onClick={() => setConfirmDelete(true)}>
              Delete
            </Button>
          )}
        </div>
      </div>

      <div className="mx-auto flex w-full max-w-[40rem] flex-1 flex-col gap-4 px-5 py-8 md:px-10">
        {state.kind === "conflict" && (
          <Notice tone="alarm">
            {state.onDisk ? "This entry was changed on another device while you were writing." : "This entry was deleted on another device."}
            <span className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
              <Button variant="link" onClick={() => keepMine(state.onDisk)}>
                Keep my version
              </Button>
              <Button variant="link" onClick={() => takeTheirs(state.onDisk)}>
                {state.onDisk ? "Use the other version" : "Let it go"}
              </Button>
            </span>
          </Notice>
        )}
        {state.kind === "error" && <Notice tone="alarm">{state.message} Your text is still here; it will retry when you keep typing.</Notice>}

        <input
          type="date"
          aria-label="Entry date"
          value={draft.date}
          onChange={(e) => e.target.value && edit({ date: e.target.value })}
          onBlur={save}
          className="w-fit rounded-md bg-transparent text-step--1 text-quiet focus:text-ink"
        />
        <input
          aria-label="Title"
          placeholder="Title"
          value={draft.title}
          onChange={(e) => edit({ title: e.target.value })}
          onBlur={save}
          maxLength={500}
          className="bg-transparent font-serif text-step-3 leading-tight tracking-tight placeholder:text-quiet/50 focus:outline-none"
          style={{ fontVariationSettings: '"opsz" 48' }}
        />
        <textarea
          aria-label="Entry"
          placeholder="What's on your mind?"
          value={draft.text}
          onChange={(e) => edit({ text: e.target.value })}
          onBlur={save}
          autoFocus={!entry}
          className="min-h-[50vh] flex-1 resize-none bg-transparent font-serif text-step-1 leading-[1.7] placeholder:text-quiet/50 focus:outline-none"
        />
      </div>
    </article>
  );
}
