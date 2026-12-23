/** Local calendar days as "YYYY-MM-DD", so an entry stays on the day it was written about. */

const pad = (n: number) => String(n).padStart(2, "0");

export function dayKeyOf(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dayKey(iso: string): string {
  return dayKeyOf(new Date(iso));
}

/** Midday local time, so the day never shifts across time zones. */
export function dayKeyToIso(key: string): string {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, m! - 1, d!, 12).toISOString();
}

export function addDays(d: Date, n: number): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
}

/** 1 = Monday ... 7 = Sunday, from the user's locale where the browser knows it. */
export function firstDayOfWeek(locale = typeof navigator !== "undefined" ? navigator.language : "en-GB"): number {
  try {
    const l = new Intl.Locale(locale) as Intl.Locale & { getWeekInfo?: () => { firstDay: number }; weekInfo?: { firstDay: number } };
    return l.getWeekInfo?.().firstDay ?? l.weekInfo?.firstDay ?? 1;
  } catch {
    return 1;
  }
}

/** The weeks of a month, each 7 days, starting on `firstDay` (1 = Monday, 7 = Sunday). Days outside the month are included. */
export function monthGrid(year: number, month: number, firstDay = 1): Date[][] {
  const first = new Date(year, month, 1, 12);
  const offset = (first.getDay() - (firstDay % 7) + 7) % 7;
  let cursor = addDays(first, -offset);
  const weeks: Date[][] = [];
  do {
    const week: Date[] = [];
    for (let i = 0; i < 7; i++) {
      week.push(cursor);
      cursor = addDays(cursor, 1);
    }
    weeks.push(week);
  } while (cursor.getMonth() === month && cursor.getFullYear() === year);
  return weeks;
}
