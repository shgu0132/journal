import { useDeferredValue, useEffect, useMemo, useRef } from "react";
import type { Entry } from "@journal/shared";
import { IconSearch } from "../ui/icons.tsx";
import { EntryRow, Highlighted } from "./EntryRow.tsx";
import { searchEntries, tagCounts } from "./search.ts";

/** Search across titles, text, tags and places. Runs in memory: nothing about the query is stored. */
export function SearchView({
  entries,
  query,
  onQuery,
  openId,
  onOpen,
}: {
  entries: Entry[];
  query: string;
  onQuery: (q: string) => void;
  openId: string | null;
  onOpen: (e: Entry) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const deferred = useDeferredValue(query);
  const hits = useMemo(() => searchEntries(entries, deferred), [entries, deferred]);
  const tags = useMemo(() => tagCounts(entries).slice(0, 24), [entries]);
  useEffect(() => input.current?.focus(), []);

  return (
    <div className="pb-8">
      <div className="sticky top-0 z-[1] bg-mist/95 px-5 pt-4 pb-3 backdrop-blur">
        <label className="flex min-h-11 items-center gap-2 rounded-lg border border-hair bg-sheet px-3 focus-within:border-brass">
          <IconSearch className="size-4 text-quiet" />
          <span className="sr-only">Search entries</span>
          <input
            ref={input}
            type="search"
            value={query}
            onChange={(e) => onQuery(e.target.value)}
            placeholder="Words, #tags or places"
            className="min-h-10 min-w-0 flex-1 bg-transparent focus:outline-none"
          />
        </label>
      </div>

      {!query.trim() ? (
        tags.length > 0 ? (
          <div className="px-5 pt-2">
            <h2 className="font-medium">Your tags</h2>
            <ul className="mt-3 flex flex-wrap gap-2">
              {tags.map((t) => (
                <li key={t.tag}>
                  <button
                    type="button"
                    onClick={() => onQuery(`#${t.tag}`)}
                    className="min-h-9 rounded-lg border border-hair bg-sheet px-3 text-step--1 hover:border-quiet"
                  >
                    #{t.tag} <span className="text-quiet">{t.count}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="px-5 pt-2 text-quiet">Search runs on this device, inside the unlocked journal.</p>
        )
      ) : (
        <>
          <p className="px-5 pb-1 text-step--1 text-quiet" aria-live="polite">
            {hits.length === 0 ? "No entries match." : `${hits.length} ${hits.length === 1 ? "entry" : "entries"}`}
          </p>
          <ul>
            {hits.map((h) => (
              <li key={h.entry.id}>
                <EntryRow
                  entry={h.entry}
                  showYear
                  selected={openId === h.entry.id}
                  onOpen={() => onOpen(h.entry)}
                  title={h.entry.title ? <Highlighted text={h.entry.title} ranges={h.titleRanges} /> : "Untitled"}
                  snippet={<Highlighted text={h.snippet.text} ranges={h.snippet.ranges} />}
                />
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
