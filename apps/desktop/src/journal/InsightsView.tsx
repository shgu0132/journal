import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Entry } from "@journal/shared";
import { Segmented } from "./Timeline.tsx";
import { addDays, dayKeyOf, firstDayOfWeek } from "./dates.ts";
import { computeInsights } from "./insights.ts";
import { MOOD_LABEL, moodColor } from "./Mood.tsx";

const compact = (n: number) => new Intl.NumberFormat(undefined, { notation: n >= 10_000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(n);

/* Activity: one hue (calm green), more entries is stronger. Level 0 is the empty track. */
const LEVELS = [0, 1, 2, 3, 4] as const;
const levelOf = (n: number) => Math.min(n, 4) as (typeof LEVELS)[number];
const levelFill = (l: number) => (l === 0 ? "var(--color-hair)" : `color-mix(in oklab, var(--color-calm) ${[0, 35, 58, 80, 100][l]}%, var(--color-sheet))`);
const CELL = 12;
const GAP = 3;

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-hair bg-sheet px-4 py-3">
      <p className="text-step--1 text-quiet">{label}</p>
      <p className="mt-1 text-step-2 font-semibold">{value}</p>
    </div>
  );
}

export function InsightsView({ entries, onPickDay }: { entries: Entry[]; onPickDay: (day: string) => void }) {
  const today = useMemo(() => new Date(), []);
  const i = useMemo(() => computeInsights(entries, today), [entries, today]);
  const [mode, setMode] = useState<"chart" | "table">("chart");
  const [hover, setHover] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // The last 53 weeks, ending with this week, columns are weeks.
  const weeks = useMemo(() => {
    const first = firstDayOfWeek() % 7;
    const end = addDays(today, (first + 6 - today.getDay() + 7) % 7); // last day of this week
    const start = addDays(end, -53 * 7 + 1);
    const cols: Date[][] = [];
    for (let w = 0; w < 53; w++) cols.push(Array.from({ length: 7 }, (_, d) => addDays(start, w * 7 + d)));
    return cols;
  }, [today]);
  const todayKey = dayKeyOf(today);

  // Phones: start scrolled to the most recent weeks.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [mode]);

  const months = useMemo(() => {
    const rows: { label: string; entries: number; days: number }[] = [];
    for (let k = 11; k >= 0; k--) {
      const d = new Date(today.getFullYear(), today.getMonth() - k, 1, 12);
      const prefix = dayKeyOf(d).slice(0, 7);
      let n = 0;
      let days = 0;
      for (const [key, c] of i.perDay) if (key.startsWith(prefix)) (n += c), days++;
      rows.push({ label: d.toLocaleDateString(undefined, { month: "long", year: "numeric" }), entries: n, days });
    }
    return rows.reverse();
  }, [i, today]);

  const moodTotal = i.moods.reduce((s, m) => s + m.count, 0);
  const moodMax = Math.max(1, ...i.moods.map((m) => m.count));
  const hoverText = (() => {
    if (!hover) return "Point at a day to see it. Choose one to open it in the calendar.";
    const n = i.perDay.get(hover) ?? 0;
    const label = new Date(`${hover}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
    return `${label}: ${n === 0 ? "nothing written" : `${n} ${n === 1 ? "entry" : "entries"}`}`;
  })();

  if (entries.length === 0) {
    return (
      <div className="mx-auto max-w-3xl px-5 py-10">
        <h1 className="font-serif text-step-3">Insights</h1>
        <p className="mt-3 text-quiet">Your streaks, rhythm and moods will show here once you've written a few entries.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-5 py-8 md:px-10">
      <h1 className="sr-only">Insights</h1>

      {/* The one number this page leads with. */}
      <section aria-label="Current streak" className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <p className="text-[4rem] leading-none font-semibold tracking-tight">{i.currentStreak}</p>
        <p className="pb-2 text-quiet">
          {i.currentStreak === 0
            ? "days in a row. Write today to start a streak."
            : i.currentStreak === 1
              ? "day in a row. Keep it going tomorrow."
              : `days in a row${i.perDay.has(todayKey) ? "" : ". Write today to keep it"}.`}
        </p>
      </section>

      <section aria-label="This year" className="mt-8 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Longest streak" value={`${i.longestStreak} ${i.longestStreak === 1 ? "day" : "days"}`} />
        <Stat label={`Entries in ${today.getFullYear()}`} value={compact(i.entriesThisYear)} />
        <Stat label={`Days written in ${today.getFullYear()}`} value={compact(i.daysThisYear)} />
        <Stat label={`Words in ${today.getFullYear()}`} value={compact(i.wordsThisYear)} />
      </section>
      <p className="mt-3 text-step--1 text-quiet">
        {compact(i.totalEntries)} {i.totalEntries === 1 ? "entry" : "entries"} and {compact(i.totalWords)} words in all.
      </p>

      <section aria-labelledby="rhythm" className="mt-12">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="rhythm" className="font-serif text-step-2">
            The last twelve months
          </h2>
          <Segmented
            label="Show as"
            value={mode}
            onChange={setMode}
            options={[
              { value: "chart", label: "Chart" },
              { value: "table", label: "Table" },
            ]}
          />
        </div>

        {mode === "chart" ? (
          <>
            <p className="mt-3 min-h-6 text-step--1 text-quiet" aria-live="polite">
              {hoverText}
            </p>
            <div ref={scroller} className="mt-2 overflow-x-auto pb-2">
              <div className="w-max">
                {/* Month labels over the week a month starts in. */}
                <div className="relative h-5 text-step--1 text-quiet" aria-hidden>
                  {weeks.map((w, wi) => {
                    const startsMonth = w.find((d) => d.getDate() === 1);
                    return startsMonth && wi < 52 ? (
                      <span key={wi} className="absolute top-0" style={{ left: wi * (CELL + GAP) }}>
                        {startsMonth.toLocaleDateString(undefined, { month: "short" })}
                      </span>
                    ) : null;
                  })}
                </div>
                <div className="flex" style={{ gap: GAP }} onMouseLeave={() => setHover(null)} role="img" aria-label="Entries per day over the last twelve months. The table view lists the same by month.">
                  {weeks.map((w, wi) => (
                    <div key={wi} className="flex flex-col" style={{ gap: GAP }}>
                      {w.map((d) => {
                        const k = dayKeyOf(d);
                        if (k > todayKey) return <span key={k} style={{ width: CELL, height: CELL }} />;
                        const n = i.perDay.get(k) ?? 0;
                        return (
                          <button
                            key={k}
                            type="button"
                            tabIndex={-1}
                            aria-hidden
                            onMouseEnter={() => setHover(k)}
                            onClick={() => onPickDay(k)}
                            className={`rounded-[3px] ${hover === k ? "outline-2 outline-offset-1 outline-ink" : ""}`}
                            style={{ width: CELL, height: CELL, background: levelFill(levelOf(n)) }}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>
              </div>
            </div>
            <div className="mt-2 flex items-center gap-1.5 text-step--1 text-quiet" aria-hidden>
              <span className="mr-1">Fewer</span>
              {LEVELS.map((l) => (
                <span key={l} className="rounded-[3px]" style={{ width: CELL, height: CELL, background: levelFill(l) }} />
              ))}
              <span className="ml-1">More</span>
            </div>
          </>
        ) : (
          <table className="mt-4 w-full max-w-md text-left">
            <thead className="text-step--1 text-quiet">
              <tr>
                <th className="py-1 font-normal">Month</th>
                <th className="py-1 text-right font-normal">Entries</th>
                <th className="py-1 text-right font-normal">Days written</th>
              </tr>
            </thead>
            <tbody className="tabular-nums">
              {months.map((m) => (
                <tr key={m.label} className="border-t border-hair">
                  <td className="py-2">{m.label}</td>
                  <td className="py-2 text-right">{m.entries}</td>
                  <td className="py-2 text-right">{m.days}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section aria-labelledby="moods" className="mt-12">
        <h2 id="moods" className="font-serif text-step-2">
          How entries felt
        </h2>
        {moodTotal === 0 ? (
          <p className="mt-3 text-quiet">Set a mood at the end of an entry to see how your days balance out.</p>
        ) : (
          <>
            <p className="mt-2 text-step--1 text-quiet">
              {moodTotal} of {i.totalEntries} entries have a mood.
            </p>
            <ul className="mt-4 flex max-w-xl flex-col gap-2.5">
              {i.moods.map((m) => (
                <li key={m.mood} className="grid grid-cols-[9.5rem_1fr_2.5rem] items-center gap-3">
                  <span className="text-step--1">{MOOD_LABEL[m.mood]}</span>
                  <span className="h-3" title={`${MOOD_LABEL[m.mood]}: ${m.count}`}>
                    {m.count > 0 && (
                      <span className="block h-3 rounded-r-[4px]" style={{ width: `${(m.count / moodMax) * 100}%`, background: moodColor(m.mood) }} />
                    )}
                  </span>
                  <span className="text-right text-step--1 tabular-nums">{m.count}</span>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>
    </div>
  );
}
