import type { ReactNode } from "react";
import type { Entry } from "@journal/shared";
import { Button } from "../ui/controls.tsx";
import { CategoryPicker } from "./CategoryPicker.tsx";
import { EntryRow } from "./EntryRow.tsx";

const monthOf = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: "long", year: "numeric" });

export type TimelineFilter = "all" | "bookmarked";

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex rounded-lg border border-hair bg-sheet p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-9 rounded-md px-3 text-step--1 font-medium transition-colors ${value === o.value ? "bg-ink text-mist" : "text-quiet hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Choosing several entries, to file them together. */
export interface Picking {
  ids: ReadonlySet<string>;
  onChange: (ids: ReadonlySet<string>) => void;
  categories: string[];
  busy: boolean;
  /** What the last filing did. */
  message: string | null;
  onFile: (category: string) => void;
  onDone: () => void;
}

/** All entries by month, newest first. */
export function Timeline({
  entries,
  loading,
  categoryPicker,
  filter,
  onFilter,
  openId,
  onOpen,
  onNew,
  picking,
  onPick,
}: {
  entries: Entry[];
  loading: boolean;
  /** Shown above the list where the side bar can't hold the categories. */
  categoryPicker?: ReactNode;
  filter: TimelineFilter;
  onFilter: (f: TimelineFilter) => void;
  openId: string | null;
  onOpen: (e: Entry) => void;
  onNew: () => void;
  picking: Picking | null;
  onPick: () => void;
}) {
  const shown = filter === "bookmarked" ? entries.filter((e) => e.bookmarked) : entries;
  const groups: { month: string; items: Entry[] }[] = [];
  for (const e of shown) {
    const m = monthOf(e.entryDate);
    const g = groups.at(-1);
    if (g && g.month === m) g.items.push(e);
    else groups.push({ month: m, items: [e] });
  }

  const chosen = picking ? shown.filter((e) => picking.ids.has(e.id)).length : 0;
  const toggle = (id: string) => {
    const ids = new Set(picking!.ids);
    if (!ids.delete(id)) ids.add(id);
    picking!.onChange(ids);
  };

  return (
    <div>
      {entries.length > 0 && (
        <div className="px-5 pt-4 pb-1">
          {categoryPicker}
          <div className="flex items-center justify-between gap-3">
            <Segmented
              label="Show"
              value={filter}
              onChange={onFilter}
              options={[
                { value: "all", label: "All" },
                { value: "bookmarked", label: "Bookmarked" },
              ]}
            />
            <Button variant="link" className="min-h-11 text-step--1" onClick={picking ? picking.onDone : onPick}>
              {picking ? "Done" : "Select"}
            </Button>
          </div>
        </div>
      )}
      {picking && entries.length > 0 && (
        <section aria-label="Selected entries" className="sticky top-0 z-[2] flex flex-col gap-2 border-b border-hair bg-mist px-5 py-3 text-step--1">
          <div className="flex items-center justify-between gap-3">
            <span role="status">{picking.message ?? (chosen ? `${chosen} selected` : "Tick the entries to file together.")}</span>
            <Button variant="link" className="shrink-0" disabled={picking.busy} onClick={() => picking.onChange(new Set(chosen === shown.length ? [] : shown.map((e) => e.id)))}>
              {chosen === shown.length && chosen > 0 ? "Clear" : `Select all ${shown.length}`}
            </Button>
          </div>
          <CategoryPicker label="Move to category" prompt="Choose…" value="" categories={picking.categories} disabled={!chosen || picking.busy} onChange={picking.onFile} />
        </section>
      )}
      {loading && <p className="px-5 py-6 text-quiet">Opening entries…</p>}
      {!loading && entries.length === 0 && (
        <div className="px-5 py-10">
          <p className="font-serif text-step-1">Nothing here yet.</p>
          <p className="mt-2 text-quiet">Start with how today felt, or one thing you noticed about yourself.</p>
          <Button variant="primary" className="mt-5" onClick={onNew}>
            Write the first entry
          </Button>
        </div>
      )}
      {!loading && entries.length > 0 && shown.length === 0 && (
        <p className="px-5 py-8 text-quiet">No bookmarks here yet. Use the bookmark button on an entry to keep it here.</p>
      )}
      {groups.map((g) => (
        <section key={g.month} aria-label={g.month}>
          <h2 className={`${picking ? "" : "sticky top-0"} z-[1] bg-mist/95 px-5 pt-5 pb-2 font-serif text-quiet backdrop-blur`}>{g.month}</h2>
          <ul>
            {g.items.map((e) => (
              <li key={e.id}>
                <EntryRow
                  entry={e}
                  selected={!picking && openId === e.id}
                  onOpen={() => (picking ? !picking.busy && toggle(e.id) : onOpen(e))}
                  {...(picking ? { ticked: picking.ids.has(e.id) } : {})}
                />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
