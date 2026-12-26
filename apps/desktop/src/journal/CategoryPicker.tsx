import { useId, useState } from "react";
import type { Entry } from "@journal/shared";
import { Button } from "../ui/controls.tsx";
import { ALL, inCategory, matchCategory, type CategoryCount, type CategoryFilter } from "./categories.ts";

const field = "min-h-11 w-full min-w-0 rounded-lg border border-hair bg-sheet px-3 disabled:opacity-50 focus:border-brass focus:outline-none";
const NEW = "new";

/** The entry's category: one of those in use, or a new one. */
export function CategoryPicker({
  value,
  categories,
  label = "Category",
  prompt,
  disabled,
  onChange,
}: {
  value: string;
  categories: string[];
  label?: string;
  /** For several entries at once: shown first, since there's no one current value. */
  prompt?: string;
  disabled?: boolean;
  onChange: (name: string) => void;
}) {
  const id = useId();
  const [naming, setNaming] = useState(false);
  const [text, setText] = useState("");
  const names = value && !categories.includes(value) ? [...categories, value].sort((a, b) => a.localeCompare(b)) : categories;

  const finish = (keep: boolean) => {
    const name = matchCategory(text, names);
    if (keep && name) onChange(name);
    setNaming(false);
    setText("");
  };

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {naming ? (
        <div className="flex items-center gap-2">
          <input
            id={id}
            autoFocus
            value={text}
            maxLength={64}
            placeholder="Name, e.g. Travel"
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") finish(true);
              if (e.key === "Escape") {
                e.stopPropagation();
                finish(false);
              }
            }}
            onBlur={() => finish(true)}
            className={field}
          />
          {/* Keeps the field focused until the click, so blur doesn't add the name first. */}
          <Button variant="link" onMouseDown={(e) => e.preventDefault()} onClick={() => finish(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <select
          id={id}
          disabled={disabled}
          value={value ? `c:${value}` : prompt ? "prompt" : "c:"}
          onChange={(e) => (e.target.value === NEW ? setNaming(true) : onChange(e.target.value.slice(2)))}
          className={field}
        >
          {prompt && (
            <option value="prompt" disabled>
              {prompt}
            </option>
          )}
          <option value="c:">No category</option>
          {names.map((n) => (
            <option key={n} value={`c:${n}`}>
              {n}
            </option>
          ))}
          <option value={NEW}>New category…</option>
        </select>
      )}
    </div>
  );
}

function choices(entries: Entry[], categories: CategoryCount[]) {
  const none = inCategory(entries, { kind: "none" }).length;
  return [
    { key: "all", label: "All entries", count: entries.length, filter: ALL },
    ...categories.map((c) => ({ key: `c:${c.name}`, label: c.name, count: c.count, filter: { kind: "one", name: c.name } as CategoryFilter })),
    ...(none ? [{ key: "none", label: "No category", count: none, filter: { kind: "none" } as CategoryFilter }] : []),
  ];
}

const keyOf = (f: CategoryFilter) => (f.kind === "one" ? `c:${f.name}` : f.kind);

interface FilterProps {
  entries: Entry[];
  categories: CategoryCount[];
  value: CategoryFilter;
  onChange: (f: CategoryFilter) => void;
}

/** Desktop: the categories, listed in the side bar. */
export function CategoryList({ entries, categories, value, active, onChange }: FilterProps & { active: boolean }) {
  return (
    <section aria-label="Categories" className="mt-5 hidden min-h-0 flex-col lg:flex">
      <h2 className="px-3 pb-1 text-step--1 text-quiet">Categories</h2>
      <ul className="min-h-0 overflow-y-auto">
        {choices(entries, categories).map((c) => {
          const on = active && keyOf(value) === c.key;
          return (
            <li key={c.key}>
              <button
                type="button"
                aria-current={on ? "true" : undefined}
                onClick={() => onChange(c.filter)}
                className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-step--1 transition-colors ${on ? "bg-sheet font-medium text-ink" : "text-quiet hover:bg-sheet hover:text-ink"}`}
              >
                <span className="min-w-0 flex-1 truncate" title={c.label}>
                  {c.label}
                </span>
                <span className="tabular-nums">{c.count}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Phones and tablets, where the side bar has no room for them. */
export function CategorySelect({ entries, categories, value, onChange }: FilterProps) {
  const all = choices(entries, categories);
  return (
    <select
      aria-label="Show category"
      value={keyOf(value)}
      onChange={(e) => onChange(all.find((c) => c.key === e.target.value)?.filter ?? ALL)}
      className={`${field} mb-3 lg:hidden`}
    >
      {all.map((c) => (
        <option key={c.key} value={c.key}>
          {c.label} ({c.count})
        </option>
      ))}
    </select>
  );
}
