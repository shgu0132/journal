import { useEffect, useRef, useState } from "react";
import { PHOTO_NODE, VIDEO_NODE, attachmentsIn, type Entry, type Mood, type PhotoAttrs, type VideoAttrs } from "@journal/shared";
import { EntryConflictError, type EntryStore, type MediaStore } from "@journal/vault";
import { onBeforeLock } from "../state/pending-saves.ts";
import { Button, Notice } from "../ui/controls.tsx";
import { IconBack, IconBookmark, IconCollapse, IconExpand, IconPlace, IconTrash } from "../ui/icons.tsx";
import { CategoryPicker } from "./CategoryPicker.tsx";
import { dayKey, dayKeyToIso } from "./dates.ts";
import { docToText, wordCount } from "./doc.ts";
import { MoodPicker } from "./Mood.tsx";
import { PHOTO_ACCEPT, VIDEO_ACCEPT, isVideoFile, preparePhoto } from "./photo-file.ts";
import { promptFor } from "./prompts.ts";
import { RichTextArea, Toolbar, useJournalEditor, useKeyboardInset } from "./RichText.tsx";
import { TagInput } from "./TagInput.tsx";
import { prepareVideo } from "./video-file.ts";
import { useVideos } from "./videos.tsx";

const AUTOSAVE_MS = 1200;

interface Draft {
  title: string;
  body: unknown;
  day: string;
  bookmarked: boolean;
  tags: string[];
  category: string;
  mood: Mood | undefined;
  place: string;
}

const draftOf = (e: Entry | null, day: string, category = ""): Draft =>
  e
    ? { title: e.title, body: e.body, day: dayKey(e.entryDate), bookmarked: e.bookmarked, tags: e.tags, category: e.category ?? "", mood: e.mood, place: e.location?.label ?? "" }
    : { title: "", body: { type: "doc", content: [{ type: "paragraph" }] }, day, bookmarked: false, tags: [], category, mood: undefined, place: "" };

const fieldsOf = (d: Draft) => ({
  title: d.title,
  body: d.body,
  entryDate: dayKeyToIso(d.day),
  bookmarked: d.bookmarked,
  tags: d.tags,
  ...(d.category ? { category: d.category } : {}),
  ...(d.mood ? { mood: d.mood } : {}),
  ...(d.place.trim() ? { location: { label: d.place.trim().slice(0, 200) } } : {}),
});

/** Apply the draft to an entry, dropping category, mood and location when cleared. */
function merge(base: Entry, d: Draft): Entry {
  const next: Entry = { ...base, ...fieldsOf(d) };
  if (!d.category) delete next.category;
  if (!d.mood) delete next.mood;
  if (!d.place.trim()) delete next.location;
  return next;
}

const isBlank = (d: Draft) => !d.title.trim() && !docToText(d.body).trim() && !attachmentsIn(d.body).length && !d.tags.length && !d.mood && !d.place.trim();

type SaveState = { kind: "idle" | "saving" | "saved" } | { kind: "error"; message: string } | { kind: "conflict"; onDisk: Entry | null };

const longDate = (day: string) =>
  new Date(dayKeyToIso(day)).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });

/**
 * One instance edits one entry: the parent gives each opened entry its own
 * `key`. `entry` null means a new entry, created on its first save so a blank
 * page leaves no file. Pending changes are saved when the editor closes; if
 * that save hits a change from another device, the text is kept as a
 * conflict copy (see "Choose versions") rather than lost.
 */
export function EntryEditor({
  store,
  media,
  entry,
  newDay,
  newCategory,
  categories,
  tagSuggestions,
  focusMode,
  onToggleFocus,
  onSaved,
  onDeleted,
  onParked,
  onBack,
}: {
  store: EntryStore;
  media: MediaStore;
  entry: Entry | null;
  newDay: string;
  /** Category a new entry starts in, or "". */
  newCategory: string;
  categories: string[];
  tagSuggestions: string[];
  focusMode: boolean;
  onToggleFocus: () => void;
  onSaved: (e: Entry) => void;
  onDeleted: (id: string) => void;
  /** A closed editor's text was kept as a conflict copy. */
  onParked: () => void;
  onBack: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(entry, newDay, newCategory));
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [promptSkip, setPromptSkip] = useState(0);
  const [bodyFocused, setBodyFocused] = useState(false);
  const base = useRef<Entry | null>(entry);
  const draftRef = useRef(draft);
  const dirty = useRef(false);
  const blocked = useRef(false); // waiting for the user to settle a conflict
  const mounted = useRef(true);
  const chain = useRef<Promise<void>>(Promise.resolve());
  const callbacks = useRef({ onSaved, onParked });
  callbacks.current = { onSaved, onParked };
  const promptRef = useRef("");
  promptRef.current = entry ? "Write here…" : promptFor(new Date(), promptSkip);
  const videos = useVideos();
  const [adding, setAdding] = useState(0);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const photoWork = useRef<Promise<void>>(Promise.resolve());
  const dateInput = useRef<HTMLInputElement>(null);
  const keyboard = useKeyboardInset();

  const edit = (patch: Partial<Draft>) => {
    dirty.current = true;
    draftRef.current = { ...draftRef.current, ...patch };
    setDraft(draftRef.current);
  };

  const editor = useJournalEditor({
    content: draft.body,
    placeholder: () => promptRef.current,
    label: "Entry",
    autofocus: !entry,
    onChange: (body) => edit({ body }),
    onPhotoFiles: (files, at) => addPhotos(files, at),
  });

  /** Store a still from the video, and start storing the video itself in the background. */
  async function videoNode(file: File): Promise<{ type: string; attrs: VideoAttrs }> {
    if (!videos) throw new Error("Videos can't be added here.");
    const { still, width, height, duration } = await prepareVideo(file);
    const thumb = still && (await media.put(still.thumb));
    const poster = still && (await media.put(still.full));
    return { type: VIDEO_NODE, attrs: { ...videos.add(file), poster, thumb, width, height, duration, caption: "" } };
  }

  /** Resize, encrypt and store the pictures, then place them (and any videos) in the text. */
  function addPhotos(files: File[], at?: number) {
    if (!files.length) return;
    setPhotoError(null);
    setAdding((n) => n + files.length);
    photoWork.current = photoWork.current.then(async () => {
      const nodes: { type: string; attrs: PhotoAttrs | VideoAttrs }[] = [];
      for (const file of files) {
        try {
          if (isVideoFile(file)) {
            nodes.push(await videoNode(file));
            continue;
          }
          const p = await preparePhoto(file);
          const thumb = await media.put(p.thumb);
          nodes.push({ type: PHOTO_NODE, attrs: { media: await media.put(p.full), thumb, width: p.width, height: p.height, caption: "" } });
        } catch (e) {
          setPhotoError(e instanceof Error ? e.message : "A photo or video couldn't be added.");
        } finally {
          setAdding((n) => n - 1);
        }
      }
      if (!nodes.length) return;
      const ed = editorRef.current;
      if (mounted.current && ed && !ed.isDestroyed) {
        const pos = Math.min(at ?? ed.state.selection.to, ed.state.doc.content.size);
        ed.chain().insertContentAt(pos, nodes).run();
      } else {
        // The entry was closed meanwhile: add them at the end and save.
        const body = draftRef.current.body as { content?: unknown[] } | null;
        edit({ body: { type: "doc", content: [...(body?.content ?? []), ...nodes] } });
        await save();
      }
    });
  }

  const editorRef = useRef(editor);
  editorRef.current = editor;

  // The placeholder is drawn by the editor; nudge it when the prompt changes.
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta("prompt", promptSkip));
  }, [editor, promptSkip]);

  useEffect(() => {
    if (!editor) return;
    const on = () => setBodyFocused(true);
    const off = () => setBodyFocused(false);
    editor.on("focus", on);
    editor.on("blur", off);
    return () => {
      editor.off("focus", on);
      editor.off("blur", off);
    };
  }, [editor]);

  /** Keep the text as a conflict copy: used when nobody is left to choose. */
  async function park() {
    const d = draftRef.current;
    if (!base.current || !dirty.current) return;
    dirty.current = false;
    try {
      await store.keepAsCopy(merge(base.current, d));
      callbacks.current.onParked();
    } catch {
      // Folder unreachable: nothing more we can do once the editor is gone.
    }
  }

  /** Queue a save of the latest draft. Saves run one at a time, in order. */
  function save(): Promise<void> {
    chain.current = chain.current.then(async () => {
      if (!dirty.current) return;
      if (blocked.current) {
        if (!mounted.current) await park();
        return;
      }
      const d = draftRef.current;
      if (!base.current && isBlank(d)) return;
      dirty.current = false;
      if (mounted.current) setState({ kind: "saving" });
      try {
        const saved = base.current ? await store.save(merge(base.current, d)) : await store.create(fieldsOf(d));
        base.current = saved;
        callbacks.current.onSaved(saved);
        if (mounted.current) setState(dirty.current ? { kind: "idle" } : { kind: "saved" });
      } catch (e) {
        dirty.current = true;
        if (e instanceof EntryConflictError) {
          blocked.current = true;
          if (mounted.current) setState({ kind: "conflict", onDisk: e.onDisk });
          else await park();
        } else if (mounted.current) {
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
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      void save();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Locking wipes the keys, so photos on their way in and pending text go first.
  useEffect(
    () =>
      onBeforeLock(async () => {
        await photoWork.current;
        await save();
        if (blocked.current) await park(); // an unanswered conflict: keep the text as a copy
      }),
    [],
  ); // eslint-disable-line react-hooks/exhaustive-deps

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
    draftRef.current = draftOf(onDisk, newDay);
    setDraft(draftRef.current);
    editor?.commands.setContent(onDisk.body as Parameters<typeof editor.commands.setContent>[0], { emitUpdate: false });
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
        dirty.current = true;
        setState({ kind: "conflict", onDisk: err.onDisk });
      } else setState({ kind: "error", message: "Couldn't delete." });
    }
  }

  const words = wordCount(`${draft.title} ${docToText(draft.body)}`);
  const status = adding > 0 ? (adding === 1 ? "Adding…" : `Adding ${adding} files…`) : state.kind === "saving" ? "Saving…" : state.kind === "saved" ? "Saved" : !base.current ? "New entry" : "";
  const emptyBody = !docToText(draft.body).trim() && !attachmentsIn(draft.body).length;
  const pickPhotos = () => photoInput.current?.click();

  return (
    <article className="flex min-h-full flex-col" aria-label={`Editing ${draft.title || "untitled entry"}`}>
      <div className="sticky top-0 z-10 border-b border-hair bg-mist/95 backdrop-blur">
        <div className="flex min-h-14 items-center gap-2 px-3 md:px-6">
          <button
            type="button"
            onClick={onBack}
            className={`flex min-h-11 items-center gap-1 rounded-lg pr-3 pl-1 text-quiet hover:text-ink ${focusMode ? "" : "md:hidden"}`}
          >
            <IconBack />
            {focusMode ? "Close" : "Entries"}
          </button>
          <p className="min-w-0 flex-1 truncate text-step--1 text-quiet" aria-live="polite">
            {status}
            {status && words > 0 ? ". " : ""}
            {words > 0 ? `${words} ${words === 1 ? "word" : "words"}` : ""}
          </p>
          {confirmDelete ? (
            <div className="flex items-center gap-3">
              <span className="text-step--1">Delete this entry?</span>
              <Button variant="link" onClick={() => setConfirmDelete(false)}>
                Keep
              </Button>
              <Button variant="link" className="text-alarm" onClick={remove}>
                Delete
              </Button>
            </div>
          ) : (
            <>
              <IconButton label={draft.bookmarked ? "Remove bookmark" : "Bookmark"} pressed={draft.bookmarked} onClick={() => edit({ bookmarked: !draft.bookmarked })}>
                <IconBookmark filled={draft.bookmarked} className={`size-5 ${draft.bookmarked ? "text-brass" : ""}`} />
              </IconButton>
              <IconButton label={focusMode ? "Leave focus mode" : "Focus mode"} className="hidden md:grid" onClick={onToggleFocus}>
                {focusMode ? <IconCollapse /> : <IconExpand />}
              </IconButton>
              <IconButton label="Delete entry" onClick={() => setConfirmDelete(true)}>
                <IconTrash />
              </IconButton>
            </>
          )}
        </div>
        {editor && <Toolbar editor={editor} onAddPhotos={pickPhotos} className="hidden border-t border-hair px-4 py-1 md:flex md:px-6" />}
      </div>

      <div className="mx-auto flex w-full max-w-[40rem] flex-1 flex-col px-5 pt-8 pb-32 md:px-10 md:pb-16">
        {state.kind === "conflict" && (
          <div className="mb-6">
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
          </div>
        )}
        {state.kind === "error" && (
          <div className="mb-6">
            <Notice tone="alarm">{state.message} Your text is still here; it will retry when you keep typing.</Notice>
          </div>
        )}

        {photoError && (
          <div className="mb-6">
            <Notice tone="alarm">
              {photoError}{" "}
              <Button variant="link" onClick={() => setPhotoError(null)}>
                Dismiss
              </Button>
            </Notice>
          </div>
        )}
        {/* Outside the toolbar, which goes away on phones while the picker is open. */}
        <input
          ref={photoInput}
          type="file"
          accept={`${PHOTO_ACCEPT},${VIDEO_ACCEPT}`}
          multiple
          hidden
          aria-label="Choose photos or videos"
          onChange={(e) => {
            addPhotos([...(e.target.files ?? [])]);
            e.target.value = "";
          }}
        />

        <div className="relative w-fit">
          <button
            type="button"
            onClick={() => {
              const el = dateInput.current;
              if (!el) return;
              try {
                el.showPicker();
              } catch {
                el.focus();
              }
            }}
            className="rounded-md text-step--1 text-quiet underline decoration-transparent underline-offset-4 hover:text-ink hover:decoration-hair"
            aria-label={`Entry date: ${longDate(draft.day)}. Change`}
          >
            {longDate(draft.day)}
          </button>
          <input
            ref={dateInput}
            type="date"
            tabIndex={-1}
            aria-hidden
            value={draft.day}
            onChange={(e) => e.target.value && edit({ day: e.target.value })}
            className="pointer-events-none absolute inset-0 opacity-0"
          />
        </div>

        <input
          aria-label="Title"
          placeholder="Title"
          value={draft.title}
          onChange={(e) => edit({ title: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              editor?.commands.focus("start");
            }
          }}
          maxLength={500}
          className="mt-3 bg-transparent font-serif text-step-3 leading-tight tracking-tight placeholder:text-quiet/50 focus:outline-none"
          style={{ fontVariationSettings: '"opsz" 48' }}
        />

        {!entry && emptyBody && (
          <p className="mt-2 text-step--1 text-quiet">
            A question to start with, if you like.{" "}
            <Button variant="link" onClick={() => setPromptSkip((n) => n + 1)}>
              Another question
            </Button>
          </p>
        )}

        <div className="mt-5 flex flex-1 flex-col">
          <RichTextArea editor={editor} />
        </div>

        <section aria-label="About this entry" className="mt-12 flex flex-col gap-6 border-t border-hair pt-6">
          <CategoryPicker value={draft.category} categories={categories} onChange={(category) => edit({ category })} />
          <MoodPicker value={draft.mood} onChange={(mood) => edit({ mood })} />
          <TagInput value={draft.tags} onChange={(tags) => edit({ tags })} suggestions={tagSuggestions} />
          <label className="flex flex-col gap-1.5">
            <span className="font-medium">Place</span>
            <span className="flex min-h-11 items-center gap-2 rounded-lg border border-hair bg-sheet px-3 focus-within:border-brass">
              <IconPlace className="size-4 text-quiet" />
              <input
                value={draft.place}
                placeholder="Where were you?"
                maxLength={200}
                onChange={(e) => edit({ place: e.target.value })}
                className="min-h-10 flex-1 bg-transparent focus:outline-none"
              />
            </span>
          </label>
        </section>
      </div>

      {/* Phones: formatting sits just above the keyboard while writing. */}
      {editor && bodyFocused && (
        <div className="fixed inset-x-0 z-20 border-t border-hair bg-sheet px-2 md:hidden" style={{ bottom: keyboard }}>
          <Toolbar editor={editor} onAddPhotos={pickPhotos} className="py-0.5" />
        </div>
      )}
    </article>
  );
}

function IconButton({
  label,
  pressed,
  className = "",
  onClick,
  children,
}: {
  label: string;
  pressed?: boolean;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={pressed}
      onClick={onClick}
      className={`grid size-11 place-items-center rounded-lg text-quiet hover:bg-hair/60 hover:text-ink ${className}`}
    >
      {children}
    </button>
  );
}
