import type { Entry } from "@journal/shared";

/*
 * Each entry can be in one category, like a journal in Apple's app. The list
 * of categories is whatever the entries use: there's nothing else to store or
 * sync, and one disappears with its last entry.
 */

/** What the journal list shows: everything, the entries without a category, or one category. */
export type CategoryFilter = { kind: "all" } | { kind: "none" } | { kind: "one"; name: string };
export const ALL: CategoryFilter = { kind: "all" };

export interface CategoryCount {
  name: string;
  count: number;
}

export const cleanCategory = (s: string) => s.trim().replace(/\s+/g, " ").slice(0, 64).trim();

const same = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/** Categories in use, by name. */
export function categoryCounts(entries: Entry[]): CategoryCount[] {
  const counts = new Map<string, number>();
  for (const e of entries) if (e.category) counts.set(e.category, (counts.get(e.category) ?? 0) + 1);
  return [...counts].map(([name, count]) => ({ name, count })).sort((a, b) => a.name.localeCompare(b.name));
}

/** "work" typed when "Work" exists means "Work". */
export function matchCategory(typed: string, existing: string[]): string {
  const name = cleanCategory(typed);
  return existing.find((c) => same(c, name)) ?? name;
}

export function inCategory(entries: Entry[], f: CategoryFilter): Entry[] {
  if (f.kind === "all") return entries;
  return entries.filter((e) => (f.kind === "none" ? !e.category : e.category === f.name));
}

/** Falls back to everything once the choice has no entries left, or there are no categories to choose from. */
export function currentFilter(f: CategoryFilter, entries: Entry[]): CategoryFilter {
  return entries.some((e) => e.category) && inCategory(entries, f).length ? f : ALL;
}
