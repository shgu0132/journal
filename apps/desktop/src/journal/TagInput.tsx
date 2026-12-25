import { useId, useState } from "react";

const clean = (t: string) => t.trim().replace(/^#+/, "").replace(/\s+/g, " ").slice(0, 64);

/** Tags as removable chips; Enter or comma adds, Backspace on empty removes the last. */
export function TagInput({ value, onChange, suggestions }: { value: string[]; onChange: (tags: string[]) => void; suggestions: string[] }) {
  const id = useId();
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const t = clean(raw);
    if (t && !value.some((v) => v.toLowerCase() === t.toLowerCase()) && value.length < 64) onChange([...value, t]);
    setText("");
  };
  const offered = suggestions.filter((s) => !value.some((v) => v.toLowerCase() === s.toLowerCase()));
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="font-medium">
        Tags
      </label>
      <div className="flex min-h-11 flex-wrap items-center gap-1.5 rounded-lg border border-hair bg-sheet px-2 py-1.5 focus-within:border-brass">
        {value.map((t) => (
          <span key={t} className="inline-flex items-center gap-1 rounded-md bg-hair/60 py-0.5 pr-1 pl-2 text-step--1">
            #{t}
            <button
              type="button"
              aria-label={`Remove tag ${t}`}
              onClick={() => onChange(value.filter((v) => v !== t))}
              className="grid size-6 place-items-center rounded text-quiet hover:bg-hair hover:text-ink"
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          list={`${id}-list`}
          value={text}
          placeholder={value.length ? "" : "Add a tag"}
          onChange={(e) => {
            const v = e.target.value;
            if (v.endsWith(",")) add(v.slice(0, -1));
            else setText(v);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              add(text);
            } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={() => text && add(text)}
          className="min-h-8 min-w-24 flex-1 bg-transparent px-1 focus:outline-none"
        />
        <datalist id={`${id}-list`}>
          {offered.slice(0, 50).map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      </div>
    </div>
  );
}
