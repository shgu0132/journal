import { describe, expect, it } from "vitest";
import type { Entry } from "@journal/shared";
import { assetsIn } from "../platform/app-version.ts";
import { ALL, categoryCounts, currentFilter, inCategory, matchCategory } from "./categories.ts";
import { dayKey, dayKeyToIso, monthGrid } from "./dates.ts";
import { docToText, wordCount } from "./doc.ts";
import { computeInsights } from "./insights.ts";
import { promptFor, PROMPTS } from "./prompts.ts";
import { parseQuery, searchEntries, tagCounts } from "./search.ts";

const p = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
let n = 0;
function entry(over: Partial<Entry> & { text?: string; day?: string }): Entry {
  const { text = "", day = "2026-12-23", ...rest } = over;
  n++;
  return {
    schema: 1,
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    userId: "00000000-0000-4000-8000-000000000000",
    title: "",
    body: { type: "doc", content: [p(text)] },
    entryDate: dayKeyToIso(day),
    createdAt: "2026-12-23T08:00:00.000Z",
    updatedAt: "2026-12-23T08:00:00.000Z",
    version: 1,
    bookmarked: false,
    tags: [],
    ...rest,
  };
}

describe("categories", () => {
  const all = [entry({ category: "Work" }), entry({ category: "Travel" }), entry({ category: "Work" }), entry({})];

  it("are listed by name with their counts, and filter the entries", () => {
    expect(categoryCounts(all)).toEqual([{ name: "Travel", count: 1 }, { name: "Work", count: 2 }]);
    expect(inCategory(all, { kind: "one", name: "Work" })).toHaveLength(2);
    expect(inCategory(all, { kind: "none" })).toEqual([all[3]]);
    expect(inCategory(all, ALL)).toHaveLength(4);
  });

  it("reuse the existing spelling and tidy spaces", () => {
    expect(matchCategory("  work ", ["Work"])).toBe("Work");
    expect(matchCategory("Family   trips", ["Work"])).toBe("Family trips");
    expect(matchCategory("   ", ["Work"])).toBe("");
  });

  it("show everything again when the chosen one is empty", () => {
    expect(currentFilter({ kind: "one", name: "Gone" }, all)).toEqual(ALL);
    expect(currentFilter({ kind: "none" }, all.slice(0, 3))).toEqual(ALL);
    expect(currentFilter({ kind: "one", name: "Work" }, all)).toEqual({ kind: "one", name: "Work" });
  });

  it("are found by search", () => {
    expect(searchEntries(all, "travel").map((h) => h.entry)).toEqual([all[1]]);
  });
});

it("finds the files a page of the built app loads", () => {
  const html = '<link rel="icon" href="data:," /><script type="module" crossorigin src="/assets/index-a1.js"></script><link rel="stylesheet" crossorigin href="/assets/index-b2.css">';
  expect(assetsIn(html)).toEqual(["/assets/index-a1.js", "/assets/index-b2.css"]);
});

describe("rich documents to text", () => {
  it("puts headings, list items and tasks on their own lines", () => {
    const doc = {
      type: "doc",
      content: [
        { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "Morning" }] },
        { type: "paragraph", content: [{ type: "text", text: "Walked " }, { type: "text", text: "far", marks: [{ type: "bold" }] }] },
        { type: "bulletList", content: [{ type: "listItem", content: [p("one")] }, { type: "listItem", content: [p("two")] }] },
        { type: "taskList", content: [{ type: "taskItem", attrs: { checked: true }, content: [p("call mum")] }] },
        { type: "paragraph" },
        { type: "blockquote", content: [p("quoted")] },
      ],
    };
    expect(docToText(doc)).toBe("Morning\nWalked far\none\ntwo\ncall mum\n\nquoted");
  });

  it("counts words in any script, keeping contractions whole", () => {
    expect(wordCount("It's a fine-ish day, 3 cafés — ok?")).toBe(7);
    expect(wordCount("  ")).toBe(0);
  });
});

describe("search", () => {
  const entries = [
    entry({ title: "Café morning", text: "Coffee with Ana by the river", tags: ["friends"], day: "2026-12-20" }),
    entry({ title: "Work", text: "A long meeting. Afterwards a quiet café.", tags: ["work"], day: "2026-12-22" }),
    entry({ title: "Evening", text: "Nothing much", location: { label: "Lisbon" }, day: "2026-12-23" }),
  ];

  it("ignores case and accents, title matches first", () => {
    const hits = searchEntries(entries, "CAFE");
    expect(hits.map((h) => h.entry.title)).toEqual(["Café morning", "Work"]);
    expect(hits[0]!.titleRanges).toEqual([[0, 4]]);
    const s = hits[1]!.snippet;
    expect(s.ranges.map(([a, b]) => s.text.slice(a, b))).toEqual(["café"]);
  });

  it("needs every word, matches tags and places, and #tag filters", () => {
    expect(searchEntries(entries, "coffee river").length).toBe(1);
    expect(searchEntries(entries, "coffee meeting").length).toBe(0);
    expect(searchEntries(entries, "lisbon")[0]!.entry.title).toBe("Evening");
    expect(searchEntries(entries, "#work").map((h) => h.entry.title)).toEqual(["Work"]);
    expect(searchEntries(entries, "#work cafe").map((h) => h.entry.title)).toEqual(["Work"]);
    expect(searchEntries(entries, "   ")).toEqual([]);
    expect(parseQuery("#Café  Two #")).toEqual({ words: ["two"], tags: ["cafe"] });
  });

  it("cuts long text around the first match", () => {
    const long = entry({ text: "word ".repeat(100) + "needle " + "tail ".repeat(100) });
    const s = searchEntries([long], "needle", 60)[0]!.snippet;
    expect(s.text.startsWith("…")).toBe(true);
    expect(s.text.endsWith("…")).toBe(true);
    expect(s.text.slice(...s.ranges[0]!)).toBe("needle");
  });

  it("counts tags", () => {
    expect(tagCounts([...entries, entry({ tags: ["work"] })])).toEqual([
      { tag: "work", count: 2 },
      { tag: "friends", count: 1 },
    ]);
  });
});

describe("insights", () => {
  const today = new Date(2026, 11, 23, 15);

  it("counts streaks, keeping yesterday's streak alive until today ends", () => {
    const es = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-22"].map((day) =>
      entry({ day }),
    );
    const i = computeInsights(es, today);
    expect(i.currentStreak).toBe(3);
    expect(i.longestStreak).toBe(4);
    expect(i.perDay.get("2026-12-22")).toBe(2);
    expect(computeInsights([...es, entry({ day: "2026-12-23" })], today).currentStreak).toBe(4);
    expect(computeInsights(es, new Date(2026, 11, 25)).currentStreak).toBe(0);
  });

  it("totals the year and moods", () => {
    const es = [
      entry({ day: "2025-12-31", text: "old year words here" }),
      entry({ day: "2026-01-05", title: "Two words", text: "and three more", mood: "pleasant" }),
      entry({ day: "2026-01-05", text: "x", mood: "pleasant" }),
      entry({ day: "2026-03-01", mood: "very-unpleasant" }),
    ];
    const i = computeInsights(es, today);
    expect(i.entriesThisYear).toBe(3);
    expect(i.daysThisYear).toBe(2);
    expect(i.wordsThisYear).toBe(6);
    expect(i.totalWords).toBe(10);
    expect(i.moods.find((m) => m.mood === "pleasant")!.count).toBe(2);
    expect(i.moods).toHaveLength(7);
  });
});

describe("dates", () => {
  it("keeps the calendar day across the round trip", () => {
    expect(dayKey(dayKeyToIso("2026-03-29"))).toBe("2026-03-29");
  });

  it("lays out a month in full weeks from the chosen first day", () => {
    const mon = monthGrid(2026, 11, 1); // December 2026 starts on a Tuesday
    expect(mon[0]![0]!.getDate()).toBe(30);
    expect(mon.every((w) => w.length === 7)).toBe(true);
    expect(mon.at(-1)!.at(-1)!.getDate()).toBe(3);
    const sun = monthGrid(2026, 11, 7);
    expect(sun[0]![0]!.getDay()).toBe(0);
    expect(sun[0]![2]!.getDate()).toBe(1);
  });
});

describe("prompts", () => {
  it("gives one prompt per day and moves on when skipped", () => {
    const d = new Date(2026, 11, 23, 9);
    expect(promptFor(d)).toBe(promptFor(new Date(2026, 11, 23, 22)));
    expect(promptFor(d, 1)).not.toBe(promptFor(d));
    expect(PROMPTS).toContain(promptFor(d, -500));
  });
});
