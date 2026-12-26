import type { Entry } from "@journal/shared";
import { docToText } from "./doc.ts";

/*
 * Search runs in memory over the decrypted entries; nothing is indexed on
 * disk. Matching ignores case and accents ("cafe" finds "Café"). Every word
 * must match somewhere in the title, text, tags, category or place; "#word" matches a tag only.
 */

export type Range = [start: number, end: number];

export interface SearchHit {
  entry: Entry;
  titleRanges: Range[];
  snippet: { text: string; ranges: Range[] };
}

export interface ParsedQuery {
  words: string[];
  tags: string[];
}

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** Folded text plus, for each folded character, where it came from in the original. */
function foldWithMap(s: string): { folded: string; map: number[] } {
  let folded = "";
  const map: number[] = [];
  let i = 0;
  for (const ch of s) {
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) map.push(i);
    folded += f;
    i += ch.length;
  }
  map.push(i);
  return { folded, map };
}

export function parseQuery(q: string): ParsedQuery {
  const words: string[] = [];
  const tags: string[] = [];
  for (const raw of q.trim().split(/\s+/)) {
    if (!raw) continue;
    if (raw.startsWith("#") && raw.length > 1) tags.push(fold(raw.slice(1)));
    else if (raw !== "#") words.push(fold(raw));
  }
  return { words, tags };
}

function rangesOf(text: string, words: string[]): Range[] {
  const { folded, map } = foldWithMap(text);
  const out: Range[] = [];
  for (const w of words) {
    let at = folded.indexOf(w);
    while (at !== -1) {
      out.push([map[at]!, map[at + w.length]!]);
      at = folded.indexOf(w, at + w.length);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  // Merge overlaps so highlighting stays simple.
  const merged: Range[] = [];
  for (const r of out) {
    const last = merged.at(-1);
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return merged;
}

function snippetOf(text: string, ranges: Range[], size: number): SearchHit["snippet"] {
  const flat = text.replace(/\s/g, " ");
  if (ranges.length === 0) {
    const t = flat.slice(0, size).trimEnd();
    return { text: t + (flat.length > size ? "…" : ""), ranges: [] };
  }
  const first = ranges[0]![0];
  let start = Math.max(0, first - Math.floor(size / 3));
  if (start > 0) {
    const space = flat.indexOf(" ", start);
    if (space !== -1 && space < first) start = space + 1;
  }
  const end = Math.min(flat.length, start + size);
  const prefix = start > 0 ? "…" : "";
  const shifted = ranges
    .filter(([a, b]) => a >= start && b <= end)
    .map(([a, b]): Range => [a - start + prefix.length, b - start + prefix.length]);
  return { text: prefix + flat.slice(start, end) + (end < flat.length ? "…" : ""), ranges: shifted };
}

/** Entries matching `query`, title matches first, then newest first. */
export function searchEntries(entries: Entry[], query: string | ParsedQuery, snippetSize = 160): SearchHit[] {
  const q = typeof query === "string" ? parseQuery(query) : query;
  if (q.words.length === 0 && q.tags.length === 0) return [];
  const hits: (SearchHit & { titleHit: boolean })[] = [];
  for (const entry of entries) {
    const tags = entry.tags.map(fold);
    if (!q.tags.every((t) => tags.includes(t))) continue;
    const title = fold(entry.title);
    const body = docToText(entry.body);
    const foldedBody = fold(body);
    const tagText = tags.join(" ");
    const location = fold(entry.location?.label ?? "");
    const category = fold(entry.category ?? "");
    if (!q.words.every((w) => title.includes(w) || foldedBody.includes(w) || tagText.includes(w) || location.includes(w) || category.includes(w))) continue;
    const titleRanges = rangesOf(entry.title, q.words);
    hits.push({ entry, titleRanges, snippet: snippetOf(body, rangesOf(body, q.words), snippetSize), titleHit: titleRanges.length > 0 });
  }
  return hits
    .sort((a, b) => Number(b.titleHit) - Number(a.titleHit))
    .map(({ titleHit: _, ...h }) => h);
}

/** All tags in use, most used first. */
export function tagCounts(entries: Entry[]): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const e of entries) for (const t of e.tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  return [...counts].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}
