import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Entry } from "@journal/shared";
import { sweepMedia, type DeviceLock, type EntryStore, type LoadResult, type MediaStore, type UnusedSince } from "@journal/vault";
import { Button, Notice } from "../ui/controls.tsx";
import { IconCalendar, IconInsights, IconJournal, IconLock, IconPlus, IconSearch, IconSettings } from "../ui/icons.tsx";
import { CalendarView } from "./CalendarView.tsx";
import { ALL, categoryCounts, currentFilter, inCategory, type CategoryFilter } from "./categories.ts";
import { CategoryList, CategorySelect } from "./CategoryPicker.tsx";
import { ConflictReview } from "./ConflictReview.tsx";
import { dayKeyOf } from "./dates.ts";
import { EntryEditor } from "./EntryEditor.tsx";
import { InsightsView } from "./InsightsView.tsx";
import { tagCounts } from "./search.ts";
import { SearchView } from "./SearchView.tsx";
import { Timeline, type TimelineFilter } from "./Timeline.tsx";

type View = "journal" | "calendar" | "search" | "insights";

/** The open editor. `key` changes only when the user opens something, never on save. */
type Open = { key: number; entry: Entry | null; id: string | null; newDay: string; newCategory: string } | null;

/** Same order as the store: entry date, then creation time. Saving never moves an entry. */
const byDateDesc = (a: Entry, b: Entry) => b.entryDate.localeCompare(a.entryDate) || b.createdAt.localeCompare(a.createdAt);

async function tidyPhotos(media: MediaStore, data: LoadResult, vaultId: string): Promise<void> {
  const key = `journal.unusedPhotos.${vaultId}`; // random ids and dates only
  try {
    const since = JSON.parse(localStorage.getItem(key) ?? "{}") as UnusedSince;
    localStorage.setItem(key, JSON.stringify(await sweepMedia(media, data, since, new Date())));
  } catch {
    // Folder unreachable or notes unreadable: nothing is deleted; try again next time.
  }
}

function minutesAgo(iso: string): string {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m === 0 ? "just now" : m === 1 ? "a minute ago" : `${m} minutes ago`;
}

const NAV: { view: View; label: string; icon: ReactNode }[] = [
  { view: "journal", label: "Journal", icon: <IconJournal /> },
  { view: "calendar", label: "Calendar", icon: <IconCalendar /> },
  { view: "search", label: "Search", icon: <IconSearch /> },
  { view: "insights", label: "Insights", icon: <IconInsights /> },
];

const typingIn = (t: EventTarget | null) =>
  t instanceof HTMLElement && (t.isContentEditable || t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT");

const railItem = "flex min-h-11 w-full items-center justify-center gap-3 rounded-lg transition-colors lg:justify-start lg:px-3";

export function Journal({
  store,
  media,
  vaultId,
  otherDevices,
  updateReady,
  onLock,
  onOpenSettings,
}: {
  store: EntryStore;
  media: MediaStore;
  vaultId: string;
  otherDevices: DeviceLock[];
  /** The server has a newer version of the app; it loads once the journal locks. */
  updateReady: boolean;
  onLock: () => void;
  onOpenSettings: () => void;
}) {
  const [data, setData] = useState<LoadResult | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [open, setOpen] = useState<Open>(null);
  const [reviewing, setReviewing] = useState(false);
  const [view, setView] = useState<View>("journal");
  const [filter, setFilter] = useState<TimelineFilter>("all");
  const [chosen, setCategory] = useState<CategoryFilter>(ALL);
  const today = dayKeyOf(new Date());
  const [calDay, setCalDay] = useState(today);
  const [calMonth, setCalMonth] = useState(today.slice(0, 8) + "01");
  const [query, setQuery] = useState("");
  const [focusMode, setFocusMode] = useState(false);

  /** Entries ticked to be filed together; null when not choosing. */
  const [picked, setPicked] = useState<ReadonlySet<string> | null>(null);
  const [filing, setFiling] = useState<{ busy: boolean; message: string | null }>({ busy: false, message: null });

  const entries = data?.entries ?? [];
  const categories = useMemo(() => categoryCounts(entries), [entries]);
  const category = currentFilter(chosen, entries);
  // Writing while a category is showing files the new entry there.
  const newCategory = view === "journal" && category.kind === "one" ? category.name : "";

  const openEditor = (entry: Entry | null, newDay = dayKeyOf(new Date())) => {
    setPicked(null);
    setOpen((o) => ({ key: (o?.key ?? 0) + 1, entry, id: entry?.id ?? null, newDay, newCategory }));
  };
  const closeEditor = () => {
    setOpen(null);
    setFocusMode(false);
  };

  const reload = useCallback(async () => {
    try {
      setData(await store.load());
      setLoadError(null);
    } catch {
      setLoadError("The journal folder can't be read right now. Check that it's still there and that OneDrive is running.");
    }
  }, [store]);

  // Once per opening, clear photo files nothing has used for a week.
  const swept = useRef(false);
  useEffect(() => {
    if (!data || swept.current) return;
    swept.current = true;
    void tidyPhotos(media, data, vaultId);
  }, [data, media, vaultId]);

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

  // "/" searches, "n" starts an entry, Escape leaves focus mode.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && focusMode) return setFocusMode(false);
      if (e.ctrlKey || e.metaKey || e.altKey || typingIn(e.target)) return;
      if (e.key === "/") {
        e.preventDefault();
        setView("search");
      } else if (e.key === "n") {
        e.preventDefault();
        openEditor(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focusMode, newCategory]);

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
    setFocusMode(false);
  };

  /** Put the ticked entries that are showing in one category ("" for none). */
  async function fileTogether(ids: string[], name: string) {
    setFiling({ busy: true, message: "Filing…" });
    let failed = 0;
    for (const id of ids) {
      try {
        const now = await store.get(id); // as it is on disk, in case another device changed it
        if (!now) throw new Error("gone");
        if ((now.category ?? "") === name) continue;
        const { category: _, ...rest } = now;
        upsert(await store.save(name ? { ...rest, category: name } : rest), -1);
      } catch {
        failed++;
      }
    }
    const moved = ids.length - failed;
    const what = `${moved} ${moved === 1 ? "entry" : "entries"}`;
    setFiling({ busy: false, message: (name ? `${what} in ${name}.` : `${what} without a category.`) + (failed ? ` ${failed} couldn't be changed; try again.` : "") });
    setPicked((p) => p && new Set());
    if (failed) void reload();
  }

  const suggestions = useMemo(() => tagCounts(entries).map((t) => t.tag), [entries]);

  if (reviewing && data && data.conflicts.length > 0) {
    return <ConflictReview store={store} conflicts={data.conflicts} onBack={() => setReviewing(false)} onResolved={reload} />;
  }

  const editing = open !== null;
  const wide = view === "insights" && !editing;
  const go = (v: View) => {
    setView(v);
    setPicked(null);
    if (v === "insights") closeEditor();
  };
  const showCategory = (f: CategoryFilter) => {
    setCategory(f);
    setView("journal");
  };
  const openId = open?.id ?? null;
  const openEntry = (e: Entry) => openId !== e.id && openEditor(e);

  const damaged = data?.unreadable.filter((u) => !u.newer) ?? [];
  const newer = (data?.unreadable.length ?? 0) - damaged.length;
  const notices = (updateReady || otherDevices.length > 0 || (data && (data.conflicts.length > 0 || data.unreadable.length > 0)) || loadError) && (
    <div className="flex flex-col gap-2 border-b border-hair px-5 py-3">
      {loadError && <Notice tone="alarm">{loadError}</Notice>}
      {updateReady && (
        <Notice>
          A new version of Journal is ready. It loads when the journal locks.{" "}
          <Button variant="link" onClick={onLock}>
            Lock and update
          </Button>
        </Notice>
      )}
      {newer > 0 && (
        <Notice>
          {newer === 1 ? "One entry was" : `${newer} entries were`} written with a newer version of Journal. Update this one to read {newer === 1 ? "it" : "them"}; nothing is lost.
        </Notice>
      )}
      {otherDevices.map((d) => (
        <Notice key={d.deviceId}>
          Also open on {d.label} (active {minutesAgo(d.heartbeatAt)}). If you edit the same entry in both places, you'll be asked which version to keep.
        </Notice>
      ))}
      {data && data.conflicts.length > 0 && (
        <Notice tone="alarm">
          {data.conflicts.length === 1 ? "One entry has" : `${data.conflicts.length} entries have`} two versions, from edits on different devices.{" "}
          <Button variant="link" onClick={() => setReviewing(true)}>
            Choose versions
          </Button>
        </Notice>
      )}
      {damaged.length > 0 && (
        <Notice tone="alarm">
          {damaged.length === 1 ? "One file" : `${damaged.length} files`} in the entries folder can't be read and{" "}
          {damaged.length === 1 ? "is" : "are"} left untouched: {damaged.map((u) => u.fileName).join(", ")}.
        </Notice>
      )}
    </div>
  );

  const list = (() => {
    switch (view) {
      case "journal":
        return (
          <Timeline
            entries={inCategory(entries, category)}
            categoryPicker={categories.length > 0 && <CategorySelect entries={entries} categories={categories} value={category} onChange={setCategory} />}
            loading={data === null && !loadError}
            filter={filter}
            onFilter={setFilter}
            openId={openId}
            onOpen={openEntry}
            onNew={() => openEditor(null)}
            onPick={() => {
              closeEditor(); // saves what's pending
              setFiling({ busy: false, message: null });
              setPicked(new Set());
            }}
            picking={
              picked && {
                ids: picked,
                onChange: (ids) => {
                  setFiling({ busy: false, message: null });
                  setPicked(ids);
                },
                categories: categories.map((c) => c.name),
                ...filing,
                onFile: (name) => {
                  const showing = inCategory(entries, category).filter((e) => filter === "all" || e.bookmarked);
                  void fileTogether(showing.filter((e) => picked.has(e.id)).map((e) => e.id), name);
                },
                onDone: () => setPicked(null),
              }
            }
          />
        );
      case "calendar":
        return (
          <CalendarView
            entries={entries}
            month={calMonth}
            onMonth={setCalMonth}
            day={calDay}
            onDay={setCalDay}
            openId={openId}
            onOpen={openEntry}
            onNewOnDay={(d) => openEditor(null, d)}
          />
        );
      case "search":
        return <SearchView entries={entries} query={query} onQuery={setQuery} openId={openId} onOpen={openEntry} />;
      case "insights":
        return (
          <InsightsView
            entries={entries}
            onPickDay={(d) => {
              setCalDay(d);
              setCalMonth(d.slice(0, 8) + "01");
              setView("calendar");
            }}
          />
        );
    }
  })();

  return (
    <div className="flex h-full">
      {/* Desktop and tablet: a rail of views. Labels from 1024px, icons only below. */}
      {!focusMode && (
        <nav aria-label="Journal" className="hidden w-[4.5rem] shrink-0 flex-col border-r border-hair px-2 py-4 md:flex lg:w-56 lg:px-3">
          <p className="mb-6 hidden px-3 font-serif text-step-2 lg:block" style={{ fontVariationSettings: '"opsz" 36' }}>
            Journal
          </p>
          <button
            type="button"
            onClick={() => openEditor(null)}
            aria-label="New entry"
            title="New entry (N)"
            className="mb-5 flex min-h-11 items-center justify-center gap-2 rounded-lg bg-brass font-medium text-on-brass hover:bg-brass-deep hover:text-sheet lg:justify-start lg:px-3"
          >
            <IconPlus />
            <span className="hidden lg:inline">New entry</span>
          </button>
          <ul className="flex flex-col gap-1">
            {NAV.map((n) => (
              <li key={n.view}>
                <button
                  type="button"
                  onClick={() => go(n.view)}
                  aria-current={view === n.view ? "page" : undefined}
                  aria-label={n.label}
                  title={n.view === "search" ? "Search (/)" : n.label}
                  className={`${railItem} ${view === n.view ? "bg-sheet font-medium text-ink" : "text-quiet hover:bg-sheet hover:text-ink"}`}
                >
                  {n.icon}
                  <span className="hidden lg:inline">{n.label}</span>
                </button>
              </li>
            ))}
          </ul>
          {categories.length > 0 && <CategoryList entries={entries} categories={categories} value={category} active={view === "journal"} onChange={showCategory} />}
          <div className="mt-auto flex shrink-0 flex-col gap-1 pt-3">
            <button type="button" onClick={onOpenSettings} aria-label="Settings" title="Settings" className={`${railItem} text-quiet hover:bg-sheet hover:text-ink`}>
              <IconSettings />
              <span className="hidden lg:inline">Settings</span>
            </button>
            <button type="button" onClick={onLock} aria-label="Lock" title="Lock" className={`${railItem} text-quiet hover:bg-sheet hover:text-ink`}>
              <IconLock />
              <span className="hidden lg:inline">Lock</span>
            </button>
          </div>
        </nav>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Phones: title bar, hidden while writing. */}
        {!editing && (
          <header className="flex min-h-14 items-center gap-1 border-b border-hair pr-2 pl-5 md:hidden">
            <h1 className="flex-1 font-serif text-step-1">{NAV.find((n) => n.view === view)!.label}</h1>
            <button type="button" onClick={onOpenSettings} aria-label="Settings" className="grid size-11 place-items-center rounded-lg text-quiet hover:text-ink">
              <IconSettings />
            </button>
            <button type="button" onClick={onLock} aria-label="Lock" className="grid size-11 place-items-center rounded-lg text-quiet hover:text-ink">
              <IconLock />
            </button>
          </header>
        )}

        {!focusMode && notices}

        <div className={`grid min-h-0 flex-1 ${wide || focusMode ? "" : "md:grid-cols-[18rem_1fr] lg:grid-cols-[22rem_1fr]"}`}>
          {!focusMode && (
            <div className={`min-h-0 overflow-y-auto ${wide ? "" : "md:border-r md:border-hair"} ${editing ? "hidden md:block" : "block"}`}>{list}</div>
          )}
          {!wide && (
            <div className={`min-h-0 overflow-y-auto ${editing ? "block" : "hidden md:block"}`}>
              {open ? (
                <EntryEditor
                  key={open.key}
                  store={store}
                  media={media}
                  entry={open.entry}
                  newDay={open.newDay}
                  newCategory={open.newCategory}
                  categories={categories.map((c) => c.name)}
                  tagSuggestions={suggestions}
                  focusMode={focusMode}
                  onToggleFocus={() => setFocusMode((f) => !f)}
                  onSaved={(e) => upsert(e, open.key)}
                  onDeleted={removeLocal}
                  onParked={reload}
                  onBack={closeEditor}
                />
              ) : (
                <div className="hidden h-full place-items-center px-10 text-center md:grid">
                  <div>
                    <p className="max-w-xs font-serif text-step-1 text-quiet">Choose an entry, or start a new one.</p>
                    <Button variant="primary" className="mt-5" onClick={() => openEditor(null)}>
                      New entry
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Phones: views along the bottom. */}
        {!editing && (
          <nav aria-label="Views" className="grid grid-cols-4 border-t border-hair bg-mist md:hidden">
            {NAV.map((n) => (
              <button
                key={n.view}
                type="button"
                onClick={() => go(n.view)}
                aria-current={view === n.view ? "page" : undefined}
                className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[0.7rem] font-medium ${view === n.view ? "text-ink" : "text-quiet"}`}
              >
                {n.icon}
                {n.label}
              </button>
            ))}
          </nav>
        )}
      </div>

      {!editing && !picked && (view === "journal" || view === "calendar") && (
        <button
          type="button"
          aria-label="New entry"
          onClick={() => openEditor(null, view === "calendar" ? calDay : undefined)}
          className="fixed right-5 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] grid size-14 place-items-center rounded-full bg-brass text-on-brass shadow-lg md:hidden"
        >
          <IconPlus className="size-6" />
        </button>
      )}
    </div>
  );
}
