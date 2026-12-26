import { useState } from "react";
import { attachmentsIn, type Entry } from "@journal/shared";
import type { Conflict, EntryStore } from "@journal/vault";
import { Button, Notice, ScreenTitle } from "../ui/controls.tsx";
import { docToText } from "./doc.ts";
import { AttachmentThumb } from "./photos.tsx";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Side by side versions of an entry that two devices edited at once. Pick the one to keep. */
export function ConflictReview({
  store,
  conflicts,
  onResolved,
  onBack,
}: {
  store: EntryStore;
  conflicts: Conflict[];
  onResolved: () => void;
  onBack: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const conflict = conflicts[0];
  if (!conflict) return null;
  const versions = [conflict.current, ...conflict.copies.map((c) => c.entry)].filter((e): e is Entry => e !== null);

  async function keep(e: Entry) {
    try {
      await store.resolveConflict(conflict!, e);
      onResolved();
    } catch {
      setError("Couldn't save your choice. Check that the journal folder is reachable and try again.");
    }
  }

  return (
    <main className="mx-auto w-full max-w-5xl px-6 py-10">
      <div className="flex items-start justify-between gap-4">
        <ScreenTitle
          title="Choose which version to keep"
          lead={`This entry was edited on two devices before they synced. ${conflicts.length > 1 ? `${conflicts.length - 1} more after this one.` : ""}`}
        />
        <Button onClick={onBack}>Later</Button>
      </div>
      {error && <Notice tone="alarm">{error}</Notice>}
      <div className="mt-6 grid gap-6 md:grid-cols-2">
        {versions.map((v, i) => (
          <section key={i} className="flex flex-col rounded-lg border border-hair bg-sheet p-5" aria-label={`Version ${i + 1}`}>
            <p className="text-step--1 text-quiet">Last edited {when(v.updatedAt)}</p>
            <h2 className="mt-2 font-serif text-step-2 leading-tight">{v.title || "Untitled"}</h2>
            {v.category && <p className="mt-1 text-step--1 text-quiet">In {v.category}</p>}
            <p className="mt-3 max-h-80 flex-1 overflow-auto whitespace-pre-wrap font-serif leading-relaxed">{docToText(v.body)}</p>
            {attachmentsIn(v.body).length > 0 && (
              <div className="mt-3 flex flex-wrap gap-2">
                {attachmentsIn(v.body).map((p, j) => (
                  <AttachmentThumb key={j} item={p} alt={p.caption || (p.kind === "video" ? "Video" : "Photo")} className="size-20" />
                ))}
              </div>
            )}
            <Button variant="primary" className="mt-5 self-start" onClick={() => keep(v)}>
              Keep this version
            </Button>
          </section>
        ))}
      </div>
      <p className="mt-6 text-step--1 text-quiet">The other version is deleted. Copy anything you want from it into this one first.</p>
    </main>
  );
}
