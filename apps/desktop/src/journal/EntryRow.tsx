import type { ReactNode } from "react";
import { attachmentsIn, type Entry } from "@journal/shared";
import { IconBookmark } from "../ui/icons.tsx";
import { mediaCountLabel, preview } from "./doc.ts";
import { MoodDot } from "./Mood.tsx";
import { AttachmentThumb } from "./photos.tsx";
import type { Range } from "./search.ts";

export function Highlighted({ text, ranges }: { text: string; ranges: Range[] }) {
  if (!ranges.length) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  ranges.forEach(([a, b], i) => {
    if (a > at) out.push(text.slice(at, a));
    out.push(
      <mark key={i} className="hit">
        {text.slice(a, b)}
      </mark>,
    );
    at = b;
  });
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

/** One entry in a list: the day, title, a line or two of text, and its marks. */
export function EntryRow({
  entry,
  selected,
  onOpen,
  title,
  snippet,
  showYear,
}: {
  entry: Entry;
  selected: boolean;
  onOpen: () => void;
  /** Search results pass highlighted title and snippet. */
  title?: ReactNode;
  snippet?: ReactNode;
  showYear?: boolean;
}) {
  const d = new Date(entry.entryDate);
  const media = attachmentsIn(entry.body)[0];
  const text = snippet ?? (preview(entry.body) || mediaCountLabel(entry.body) || <span className="italic">No text yet</span>);
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-current={selected ? "true" : undefined}
      className={`group relative flex w-full gap-4 px-5 py-3.5 text-left transition-colors hover:bg-sheet ${selected ? "bg-sheet" : ""}`}
    >
      {selected && <span aria-hidden className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-brass" />}
      <span className="flex w-10 shrink-0 flex-col items-center pt-0.5 leading-none">
        <span className="text-step--1 text-quiet">{d.toLocaleDateString(undefined, { weekday: "short" })}</span>
        <span className="mt-1 font-serif text-step-2" style={{ fontVariationSettings: '"opsz" 36' }}>
          {d.getDate()}
        </span>
        {showYear && <span className="mt-1 text-step--1 text-quiet">{d.toLocaleDateString(undefined, { month: "short" })}</span>}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate font-medium">{title ?? (entry.title || "Untitled")}</span>
          {entry.mood && <MoodDot mood={entry.mood} />}
          {entry.bookmarked && (
            <span role="img" aria-label="Bookmarked" title="Bookmarked">
              <IconBookmark filled className="size-4 text-brass" />
            </span>
          )}
        </span>
        <span className="mt-0.5 line-clamp-2 text-step--1 text-quiet">{text}</span>
        {(entry.category || entry.tags.length > 0 || entry.location) && (
          <span className="mt-1.5 flex flex-wrap gap-x-2 gap-y-0.5 text-step--1 text-quiet">
            {entry.category && <span className="max-w-full truncate font-medium">{entry.category}</span>}
            {entry.tags.slice(0, 4).map((t) => (
              <span key={t}>#{t}</span>
            ))}
            {entry.tags.length > 4 && <span>+{entry.tags.length - 4}</span>}
            {entry.location && <span className="truncate">{entry.location.label}</span>}
          </span>
        )}
      </span>
      {media && <AttachmentThumb item={media} className="size-14 self-center" />}
    </button>
  );
}
