import { useCallback, useEffect, useState } from "react";
import type { Entry } from "@journal/shared";
import type { DeviceLock, EntryStore, LoadResult } from "@journal/vault";
import { Button, Notice } from "../ui/controls.tsx";
import { ConflictReview } from "./ConflictReview.tsx";
import { EntryEditor } from "./EntryEditor.tsx";
import { preview } from "./doc.ts";

/** The open editor. `key` changes only when the user opens something, never on save. */
type Open = { key: number; entry: Entry | null; id: string | null } | null;

/** Same order as the store: entry date, then creation time. Saving never moves an entry. */
const byDateDesc = (a: Entry, b: Entry) => b.entryDate.localeCompare(a.entryDate) || b.createdAt.localeCompare(a.createdAt);
const monthOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });
const dayOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: "short", day: "numeric" });

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m === 0 ? "just now" : m === 1 ? "a minute ago" : `${m} minutes ago`;
}

export function Journal({
  store,
  otherDevices,
  onLock,
  onOpenSettings,
}: {
  store: EntryStore;
  otherDevices: DeviceLock[];
  onLock: () => void;
  onOpenSettings: () => void;
}) {
  const [data, setData] = useState<LoadResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const openEditor = (entry: Entry | null) => setOpen((o) => ({ key: (o?.key ?? 0) + 1, entry, id: entry?.id ?? null }));
  const [reviewing, setReviewing] = useState(false);

  const reload = useCallback(async () => {
    try {
      setData(await store.load());
      setLoadError(null);
    } catch {
      setLoadError("The journal folder can't be read right now. Check that it's still there and that OneDrive is running.");
    }
  }, [store]);

  // Pick up changes synced from other devices whenever the window comes back.
  useEffect(() => {
    void reload();
    const onFocus = () => document.visibilityState === "visible" && void reload();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [reload]);

  // A save updates the list; it only marks the entry as open if it came from
  // the editor that's still showing (a new entry just got its id).
  const upsert = (e: Entry, fromKey: number) => {
    setData((d) => {
      if (!d) return d;
      const others = d.entries.filter((x) => x.id !== e.id);
      return { ...d, entries: [...others, e].sort(byDateDesc) };
    });
    setOpen((o) => (o && o.key === fromKey ? { ...o, id: e.id } : o));
  };
  const removeLocal = (id: string) => {
    setData((d) => d && { ...d, entries: d.entries.filter((x) => x.id !== id) });
    setOpen((o) => (o?.id === id ? null : o));
  };

  if (reviewing && data && data.conflicts.length > 0) {
    return (
      <ConflictReview
        store={store}
        conflicts={data.conflicts}
        onBack={() => setReviewing(false)}
        onResolved={async () => {
          await reload();
        }}
      />
    );
  }

  const entries = data?.entries ?? [];
  const editing = open !== null;

  // Group the list by month.
  const groups: { month: string; items: Entry[] }[] = [];
  for (const e of entries) {
    const m = monthOf(e.entryDate);
    const g = groups.at(-1);
    if (g && g.month === m) g.items.push(e);
    else groups.push({ month: m, items: [e] });
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center justify-between gap-3 border-b border-hair px-5 py-3">
        <p className="font-serif text-step-1">Journal</p>
        <nav className="flex items-center gap-2" aria-label="Journal">
          <div className="hidden md:block">
            <Button variant="primary" onClick={() => openEditor(null)}>
              New entry
            </Button>
          </div>
          <Button onClick={onOpenSettings}>Security</Button>
          <Button onClick={onLock}>Lock</Button>
        </nav>
      </header>

      {(otherDevices.length > 0 || (data && (data.conflicts.length > 0 || data.unreadable.length > 0)) || loadError) && (
        <div className="flex flex-col gap-2 border-b border-hair px-5 py-3">
          {loadError && <Notice tone="alarm">{loadError}</Notice>}
          {otherDevices.map((d) => (
            <Notice key={d.deviceId}>
              Also open on {d.label} (active {minutesAgo(d.heartbeatAt)}). If you edit the same entry in both places, you'll be asked which version to keep.
            </Notice>
          ))}
          {data && data.conflicts.length > 0 && (
            <Notice tone="alarm">
              {data.conflicts.length === 1 ? "One entry was" : `${data.conflicts.length} entries were`} edited on two devices at once.{" "}
              <Button variant="link" onClick={() => setReviewing(true)}>
                Choose versions
              </Button>
            </Notice>
          )}
          {data && data.unreadable.length > 0 && (
            <Notice tone="alarm">
              {data.unreadable.length === 1 ? "One file" : `${data.unreadable.length} files`} in the entries folder can't be read and{" "}
              {data.unreadable.length === 1 ? "is" : "are"} left untouched: {data.unreadable.map((u) => u.fileName).join(", ")}.
            </Notice>
          )}
        </div>
      )}

      <div className="grid min-h-0 flex-1 md:grid-cols-[20rem_1fr]">
        <nav aria-label="Entries" className={`overflow-y-auto border-hair md:block md:border-r ${editing ? "hidden" : "block"}`}>
          {data === null && !loadError && <p className="px-5 py-6 text-quiet">Opening entries…</p>}
          {data && entries.length === 0 && (
            <div className="px-5 py-10">
              <p className="font-serif text-step-1">Nothing here yet.</p>
              <p className="mt-2 text-quiet">Start with how today felt, or one thing you noticed about yourself.</p>
              <Button variant="primary" className="mt-5" onClick={() => openEditor(null)}>
                Write the first entry
              </Button>
            </div>
          )}
          {groups.map((g) => (
            <section key={g.month} aria-label={g.month}>
              <h2 className="sticky top-0 bg-mist px-5 pt-5 pb-2 font-serif text-quiet">{g.month}</h2>
              <ul>
                {g.items.map((e) => (
                  <li key={e.id}>
                    <button
                      type="button"
                      onClick={() => open?.id !== e.id && openEditor(e)}
                      aria-current={open?.id === e.id ? "true" : undefined}
                      className={`flex w-full gap-4 px-5 py-3 text-left hover:bg-sheet ${open?.id === e.id ? "bg-sheet" : ""}`}
                    >
                      <span className="w-12 shrink-0 pt-0.5 text-step--1 text-quiet tabular-nums">{dayOf(e.entryDate)}</span>
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{e.title || "Untitled"}</span>
                        <span className="line-clamp-2 text-step--1 text-quiet">{preview(e.body) || "No text yet"}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </nav>

        <div className={`min-h-0 overflow-y-auto ${editing ? "block" : "hidden md:block"}`}>
          {open ? (
            <EntryEditor
              key={open.key}
              store={store}
              entry={open.entry}
              onSaved={(e) => upsert(e, open.key)}
              onDeleted={removeLocal}
              onBack={() => setOpen(null)}
            />
          ) : (
            <div className="hidden h-full place-items-center px-10 text-center text-quiet md:grid">
              <p className="max-w-xs font-serif text-step-1">Choose an entry, or start a new one.</p>
            </div>
          )}
        </div>
      </div>

      {!editing && (
        <button
          type="button"
          aria-label="New entry"
          onClick={() => openEditor(null)}
          className="fixed right-5 bottom-[calc(1.25rem+env(safe-area-inset-bottom))] grid size-14 place-items-center rounded-full bg-brass text-on-brass shadow-lg md:hidden"
        >
          <svg viewBox="0 0 24 24" className="size-6" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
      )}
    </div>
  );
}
