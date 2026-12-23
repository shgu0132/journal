import { useMemo, useRef, type KeyboardEvent } from "react";
import type { Entry } from "@journal/shared";
import { Button } from "../ui/controls.tsx";
import { IconBack, IconForward } from "../ui/icons.tsx";
import { addDays, dayKey, dayKeyOf, dayKeyToIso, firstDayOfWeek, monthGrid } from "./dates.ts";
import { EntryRow } from "./EntryRow.tsx";

/** A month of days; days with entries carry a mark. The chosen day's entries are listed below. */
export function CalendarView({
  entries,
  month,
  onMonth,
  day,
  onDay,
  openId,
  onOpen,
  onNewOnDay,
}: {
  entries: Entry[];
  /** First day of the shown month, "YYYY-MM-01". */
  month: string;
  onMonth: (m: string) => void;
  day: string;
  onDay: (d: string) => void;
  openId: string | null;
  onOpen: (e: Entry) => void;
  onNewOnDay: (d: string) => void;
}) {
  const firstDay = useMemo(() => firstDayOfWeek(), []);
  const byDay = useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) {
      const k = dayKey(e.entryDate);
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [entries]);
  const [y, mo] = month.split("-").map(Number) as [number, number];
  const weeks = monthGrid(y, mo - 1, firstDay);
  const today = dayKeyOf(new Date());
  const grid = useRef<HTMLDivElement>(null);
  const monthName = new Date(y, mo - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const weekdayNames = weeks[0]!.map((d) => ({ short: d.toLocaleDateString(undefined, { weekday: "narrow" }), long: d.toLocaleDateString(undefined, { weekday: "long" }) }));
  const shift = (n: number) => {
    const d = new Date(y, mo - 1 + n, 1, 12);
    onMonth(dayKeyOf(d).slice(0, 8) + "01");
  };
  const pick = (k: string) => {
    onDay(k);
    if (k.slice(0, 7) !== month.slice(0, 7)) onMonth(k.slice(0, 8) + "01");
  };

  // Arrow keys move between days, like a date picker.
  function onKey(e: KeyboardEvent) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    if (!step) return;
    e.preventDefault();
    const next = dayKeyOf(addDays(new Date(dayKeyToIso(day)), step));
    pick(next);
    requestAnimationFrame(() => grid.current?.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus());
  }

  const dayEntries = byDay.get(day) ?? [];
  const dayLabel = new Date(dayKeyToIso(day)).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });

  return (
    <div className="px-3 pt-4 pb-8">
      <div className="flex items-center gap-1 px-2">
        <h2 className="flex-1 font-serif text-step-1 whitespace-nowrap md:text-step-0 lg:text-step-1" aria-live="polite">
          {monthName}
        </h2>
        <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="grid size-11 place-items-center rounded-lg text-quiet hover:bg-hair/60 hover:text-ink">
          <IconBack />
        </button>
        <button type="button" aria-label="Next month" onClick={() => shift(1)} className="grid size-11 place-items-center rounded-lg text-quiet hover:bg-hair/60 hover:text-ink">
          <IconForward />
        </button>
        <Button variant="link" className="ml-1" onClick={() => pick(today)}>
          Today
        </Button>
      </div>

      <div ref={grid} role="grid" aria-label={monthName} onKeyDown={onKey} className="mt-3">
        <div role="row" className="grid grid-cols-7">
          {weekdayNames.map((w, i) => (
            <span key={i} role="columnheader" aria-label={w.long} className="pb-1 text-center text-step--1 text-quiet">
              {w.short}
            </span>
          ))}
        </div>
        {weeks.map((week, wi) => (
          <div role="row" key={wi} className="grid grid-cols-7">
            {week.map((d) => {
              const k = dayKeyOf(d);
              const count = byDay.get(k)?.length ?? 0;
              const inMonth = d.getMonth() === mo - 1;
              const chosen = k === day;
              return (
                <span role="gridcell" key={k} aria-selected={chosen} className="grid place-items-center py-0.5">
                  <button
                    type="button"
                    data-day={k}
                    tabIndex={chosen ? 0 : -1}
                    onClick={() => pick(k)}
                    aria-label={`${d.toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" })}${count ? `, ${count} ${count === 1 ? "entry" : "entries"}` : ""}`}
                    className={`relative grid size-11 place-items-center rounded-full tabular-nums transition-colors ${
                      chosen ? "bg-ink text-mist" : count ? "font-medium hover:bg-hair/60" : "hover:bg-hair/60"
                    } ${inMonth ? "" : "text-quiet/60"} ${k === today && !chosen ? "ring-1 ring-brass" : ""}`}
                  >
                    {d.getDate()}
                    {count > 0 && (
                      <span aria-hidden className="absolute bottom-1.5 flex gap-0.5">
                        {Array.from({ length: Math.min(count, 3) }, (_, i) => (
                          <span key={i} className={`size-1 rounded-full ${chosen ? "bg-mist" : "bg-brass"}`} />
                        ))}
                      </span>
                    )}
                  </button>
                </span>
              );
            })}
          </div>
        ))}
      </div>

      <section aria-label={dayLabel} className="mt-6 border-t border-hair pt-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-2">
          <h3 className="font-serif text-step-1">{dayLabel}</h3>
          <Button variant="link" className="shrink-0 whitespace-nowrap" onClick={() => onNewOnDay(day)}>
            Write about this day
          </Button>
        </div>
        {dayEntries.length === 0 ? (
          <p className="px-2 pt-3 text-quiet">Nothing written for this day.</p>
        ) : (
          <ul className="-mx-3 mt-2">
            {dayEntries.map((e) => (
              <li key={e.id}>
                <EntryRow entry={e} selected={openId === e.id} onOpen={() => onOpen(e)} />
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
