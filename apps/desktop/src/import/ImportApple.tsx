import { useEffect, useMemo, useRef, useState } from "react";
import type { EntryStore, MediaStore, UnlockedVault } from "@journal/vault";
import { dayKeyToIso } from "../journal/dates.ts";
import { MOOD_LABEL } from "../journal/Mood.tsx";
import { onBeforeLock } from "../state/pending-saves.ts";
import { Button, Notice, ScreenTitle } from "../ui/controls.tsx";
import { NotAnExportError, planAppleImport, runAppleImport, type ImportProgress, type Plan, type PlannedEntry } from "./apple-import.ts";

type Stage =
  | { kind: "choose"; error?: string }
  | { kind: "reading" }
  | { kind: "review"; plan: Plan; problem?: string }
  | { kind: "importing"; plan: Plan; progress: ImportProgress }
  | { kind: "done"; imported: number; notes: string[] };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const day = (key: string) => new Date(dayKeyToIso(key)).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** Settings > Import from Apple Journal: choose the folder, look it over, bring it in. */
export function ImportApple({ store, media, session, onBack }: { store: EntryStore; media: MediaStore; session: UnlockedVault; onBack: () => void }) {
  const [stage, setStage] = useState<Stage>({ kind: "choose" });
  const [moods, setMoods] = useState(true);
  const [tags, setTags] = useState(true);
  const folder = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);

  useEffect(() => onBeforeLock(async () => running.current?.abort()), []);
  useEffect(() => () => running.current?.abort(), []);
  const importing = stage.kind === "importing";
  useEffect(() => {
    if (!importing) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [importing]);

  async function read(files: File[]) {
    if (!files.length) return;
    setStage({ kind: "reading" });
    try {
      setStage({ kind: "review", plan: await planAppleImport(files, store, session) });
    } catch (e) {
      setStage({ kind: "choose", error: e instanceof NotAnExportError ? e.message : `The folder couldn't be read. ${e instanceof Error ? e.message : ""}` });
    }
  }

  async function run(plan: Plan) {
    const stop = new AbortController();
    running.current = stop;
    setStage({ kind: "importing", plan, progress: { done: 0, total: plan.entries.filter((e) => !e.already).length, title: "" } });
    try {
      const knownTags = [...new Set((await store.load()).entries.flatMap((e) => e.tags))];
      const result = await runAppleImport(plan, {
        store,
        media,
        knownTags,
        options: { moods, tags },
        signal: stop.signal,
        onProgress: (progress) => !stop.signal.aborted && setStage({ kind: "importing", plan, progress }),
      });
      setStage({ kind: "done", ...result });
    } catch (e) {
      const why = stop.signal.aborted ? "Stopped." : e instanceof Error ? e.message : "The import stopped.";
      setStage({ kind: "review", plan, problem: `${why} What's already in stays in; importing again carries on with the rest.` });
    }
  }

  return (
    <main className="mx-auto w-full max-w-[42rem] px-6 py-12">
      <div className="flex items-start justify-between gap-4">
        <ScreenTitle title="Import from Apple Journal" lead="Everything is encrypted on this device before it's saved." />
        {!importing && <Button onClick={onBack}>{stage.kind === "done" ? "Done" : "Back"}</Button>}
      </div>
      <input
        ref={folder}
        type="file"
        hidden
        aria-label="Exported folder"
        // Not in React's types; picks a whole folder.
        {...{ webkitdirectory: "" }}
        onChange={(e) => {
          void read([...(e.target.files ?? [])]);
          e.target.value = "";
        }}
      />

      {(stage.kind === "choose" || stage.kind === "reading") && (
        <div className="flex flex-col gap-5">
          <ol className="flex list-decimal flex-col gap-2 pl-5">
            <li>In your iPhone's settings for Journal, export all entries.</li>
            <li>Copy the export to this computer. If it's a zip file, extract it.</li>
            <li>Choose the extracted folder, the one with Entries and Resources inside.</li>
          </ol>
          <p className="text-quiet">Your browser may call this an upload. The files are only read here, by this page.</p>
          {stage.kind === "choose" && stage.error && <Notice tone="alarm">{stage.error}</Notice>}
          <Button variant="primary" className="self-start" busy={stage.kind === "reading"} onClick={() => folder.current?.click()}>
            {stage.kind === "reading" ? "Reading the folder…" : "Choose folder"}
          </Button>
        </div>
      )}

      {stage.kind === "review" && <Review plan={stage.plan} problem={stage.problem} moods={moods} tags={tags} onMoods={setMoods} onTags={setTags} onRun={() => run(stage.plan)} onOther={() => folder.current?.click()} />}

      {stage.kind === "importing" && (
        <div className="flex flex-col gap-4" role="status">
          <progress aria-label="Import" className="h-2 w-full accent-brass" value={stage.progress.done} max={Math.max(1, stage.progress.total)} />
          <p>
            {stage.progress.done} of {count(stage.progress.total, "entry", "entries")} imported.
            {stage.progress.title && <span className="block truncate text-quiet">Now: {stage.progress.title}</span>}
          </p>
          <p className="text-quiet">Keep the journal open until it's done.</p>
          <Button className="self-start" onClick={() => running.current?.abort()}>
            Stop
          </Button>
        </div>
      )}

      {stage.kind === "done" && (
        <div className="flex flex-col gap-5">
          <Notice tone="calm">{count(stage.imported, "entry", "entries")} imported.</Notice>
          <p>To file them, use Select above the list of entries, tick the ones that belong together, and choose a category.</p>
          <p className="text-quiet">The exported folder is not encrypted. Once you've checked your entries here, delete it from this computer.</p>
          {stage.notes.length > 0 && (
            <Notice tone="alarm">
              Some photos or videos couldn't be brought in:
              <ul className="mt-1 list-disc pl-5">
                {stage.notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            </Notice>
          )}
        </div>
      )}
    </main>
  );
}

function Review({
  plan,
  problem,
  moods,
  tags,
  onMoods,
  onTags,
  onRun,
  onOther,
}: {
  plan: Plan;
  problem: string | undefined;
  moods: boolean;
  tags: boolean;
  onMoods: (on: boolean) => void;
  onTags: (on: boolean) => void;
  onRun: () => void;
  onOther: () => void;
}) {
  const fresh = useMemo(() => plan.entries.filter((e) => !e.already), [plan, problem]);
  const old = plan.entries.length - fresh.length;
  const total = (f: (e: PlannedEntry) => number) => fresh.reduce((n, e) => n + f(e), 0);
  const photos = total((e) => e.media.filter((m) => m.kind === "photo").length);
  const videos = total((e) => e.media.length) - photos;
  const missing = total((e) => e.missing);
  const box = "mt-1 size-4 shrink-0 accent-brass";
  return (
    <div className="flex flex-col gap-5">
      {problem && <Notice tone="alarm">{problem}</Notice>}
      <p className="font-serif text-step-1">
        {fresh.length ? `${count(fresh.length, "new entry", "new entries")}, with ${count(photos, "photo")} and ${count(videos, "video")}.` : "Everything in this folder is already in your journal."}
      </p>
      {old > 0 && fresh.length > 0 && <p className="text-quiet">{count(old, "entry", "entries")} already imported will be skipped.</p>}
      {plan.absent > 0 && <Notice>Apple's index lists {count(plan.absent, "more entry", "more entries")} not in this folder. If you didn't leave them out on purpose, copy the export again.</Notice>}
      {missing > 0 && (
        <Notice>
          {count(missing, "photo or video is", "photos or videos are")} missing from this folder. Those entries come in without them, with a note. They can't be added by importing again later.
        </Notice>
      )}
      {plan.unreadable.length > 0 && <Notice tone="alarm">Not recognised as entries: {plan.unreadable.join(", ")}.</Notice>}

      {fresh.length > 0 && (
        <>
          <ul aria-label="Entries to import" className="max-h-80 divide-y divide-hair overflow-y-auto rounded-lg border border-hair bg-sheet">
            {fresh.map((e) => (
              <li key={e.id} className="flex items-baseline gap-4 px-4 py-2.5">
                <span className="w-24 shrink-0 text-step--1 text-quiet">{day(e.day)}</span>
                <span className="min-w-0 flex-1 truncate">{e.title || "Untitled"}</span>
                <span className="shrink-0 text-step--1 text-quiet">
                  {[e.media.length && count(e.media.length, "file"), moods && e.mood && MOOD_LABEL[e.mood]].filter(Boolean).join(", ")}
                </span>
              </li>
            ))}
          </ul>
          {fresh.some((e) => e.feelings.length > 0) && (
            <fieldset className="flex flex-col gap-3">
              <legend className="mb-2 font-medium">State of mind</legend>
              <label className="flex gap-3">
                <input type="checkbox" className={box} checked={moods} onChange={(e) => onMoods(e.target.checked)} />
                <span>
                  Estimate the mood
                  <span className="block text-step--1 text-quiet">Apple exports the feelings you chose but not how pleasant the day was, so this is a guess from those words. You can change it in each entry.</span>
                </span>
              </label>
              <label className="flex gap-3">
                <input type="checkbox" className={box} checked={tags} onChange={(e) => onTags(e.target.checked)} />
                <span>
                  Add feelings and causes as tags
                  <span className="block text-step--1 text-quiet">For example #Hopeful and #Family.</span>
                </span>
              </label>
            </fieldset>
          )}
        </>
      )}
      <div className="flex flex-wrap items-center gap-5">
        {fresh.length > 0 && (
          <Button variant="primary" onClick={onRun}>
            Import {count(fresh.length, "entry", "entries")}
          </Button>
        )}
        <Button variant="link" onClick={onOther}>
          Choose another folder
        </Button>
      </div>
    </div>
  );
}
