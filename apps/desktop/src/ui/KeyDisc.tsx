/**
 * The memorable element: a brass disc standing in for the YubiKey's gold
 * contact. It breathes while waiting for a touch, fills when done, and
 * turns to an outline when idle.
 */
export type DiscState = "idle" | "waiting" | "done" | "failed";

export function KeyDisc({ state, label }: { state: DiscState; label: string }) {
  const ring = {
    idle: "border-2 border-hair bg-transparent",
    waiting: "key-disc-waiting bg-brass",
    done: "bg-calm",
    failed: "border-2 border-alarm bg-transparent",
  }[state];
  return (
    <div className="flex items-center gap-5" role="status" aria-live="polite">
      <div className={`grid size-20 shrink-0 place-items-center rounded-full transition-colors ${ring}`} aria-hidden>
        <div
          className={`size-9 rounded-full ${state === "waiting" ? "bg-brass-deep/40" : state === "done" ? "bg-sheet/30" : "bg-hair/60"}`}
        />
      </div>
      <p className="font-serif text-step-1 leading-snug">{label}</p>
    </div>
  );
}
