import { MOODS, type Entry, type Mood } from "@journal/shared";
import { addDays, dayKey, dayKeyOf } from "./dates.ts";
import { docToText, wordCount } from "./doc.ts";

export interface Insights {
  /** Days in a row with an entry, ending today (or yesterday, if today isn't written yet). */
  currentStreak: number;
  longestStreak: number;
  totalEntries: number;
  totalWords: number;
  entriesThisYear: number;
  daysThisYear: number;
  wordsThisYear: number;
  /** Entries per local day ("YYYY-MM-DD"). */
  perDay: Map<string, number>;
  /** Entries with each mood, unpleasant to pleasant; entries without a mood aren't counted. */
  moods: { mood: Mood; count: number }[];
}

export function computeInsights(entries: Entry[], today = new Date()): Insights {
  const perDay = new Map<string, number>();
  const year = String(today.getFullYear());
  let totalWords = 0;
  let entriesThisYear = 0;
  let wordsThisYear = 0;
  const moodCount = new Map<Mood, number>();

  for (const e of entries) {
    const key = dayKey(e.entryDate);
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
    const words = wordCount(`${e.title}\n${docToText(e.body)}`);
    totalWords += words;
    if (key.startsWith(year)) {
      entriesThisYear++;
      wordsThisYear += words;
    }
    if (e.mood) moodCount.set(e.mood, (moodCount.get(e.mood) ?? 0) + 1);
  }

  // Longest run of consecutive days.
  const days = [...perDay.keys()].sort();
  let longestStreak = 0;
  let run = 0;
  let prev: string | null = null;
  for (const d of days) {
    run = prev && dayKeyOf(addDays(new Date(`${prev}T12:00:00`), 1)) === d ? run + 1 : 1;
    longestStreak = Math.max(longestStreak, run);
    prev = d;
  }

  // Current run: today counts if written; otherwise the run that ended yesterday is still alive.
  let cursor = perDay.has(dayKeyOf(today)) ? today : addDays(today, -1);
  let currentStreak = 0;
  while (perDay.has(dayKeyOf(cursor))) {
    currentStreak++;
    cursor = addDays(cursor, -1);
  }

  return {
    currentStreak,
    longestStreak,
    totalEntries: entries.length,
    totalWords,
    entriesThisYear,
    daysThisYear: days.filter((d) => d.startsWith(year)).length,
    wordsThisYear,
    perDay,
    moods: MOODS.map((mood) => ({ mood, count: moodCount.get(mood) ?? 0 })),
  };
}
