import { MOODS, type Mood } from "@journal/shared";

export const MOOD_LABEL: Record<Mood, string> = {
  "very-unpleasant": "Very unpleasant",
  unpleasant: "Unpleasant",
  "slightly-unpleasant": "Slightly unpleasant",
  neutral: "Neutral",
  "slightly-pleasant": "Slightly pleasant",
  pleasant: "Pleasant",
  "very-pleasant": "Very pleasant",
};

export const moodColor = (m: Mood) => `var(--color-mood-${MOODS.indexOf(m) + 1})`;

/** A small mood mark for lists; always carries its label for screen readers and on hover. */
export function MoodDot({ mood, className = "" }: { mood: Mood; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`Mood: ${MOOD_LABEL[mood]}`}
      title={MOOD_LABEL[mood]}
      className={`inline-block size-2.5 shrink-0 rounded-full ${className}`}
      style={{ background: moodColor(mood) }}
    />
  );
}

/**
 * Seven steps from very unpleasant to very pleasant. The steps grow toward
 * the poles so the scale reads by size as well as colour.
 */
export function MoodPicker({ value, onChange }: { value: Mood | undefined; onChange: (m: Mood | undefined) => void }) {
  return (
    <fieldset>
      <legend className="mb-2 font-medium">
        How did it feel? <span className="font-normal text-quiet">{value ? MOOD_LABEL[value] : "Not set"}</span>
      </legend>
      <div className="flex items-center gap-1" role="radiogroup" aria-label="Mood">
        {MOODS.map((m, i) => {
          const size = 14 + Math.abs(i - 3) * 4; // 14px at neutral, 26px at the poles
          const on = value === m;
          return (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={on}
              aria-label={MOOD_LABEL[m]}
              title={MOOD_LABEL[m]}
              onClick={() => onChange(on ? undefined : m)}
              className="grid size-11 place-items-center rounded-full"
            >
              <span
                className={`block rounded-full transition-transform ${on ? "ring-2 ring-ink ring-offset-2 ring-offset-mist" : "opacity-75 hover:opacity-100"}`}
                style={{ width: size, height: size, background: moodColor(m) }}
              />
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between px-2 text-step--1 text-quiet" aria-hidden>
        <span>Unpleasant</span>
        <span>Pleasant</span>
      </div>
    </fieldset>
  );
}
