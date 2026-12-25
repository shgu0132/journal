/** Setup is a real sequence, so it is numbered. Side rail on wide screens, one line on phones. */
export function Steps({ steps, current }: { steps: string[]; current: number }) {
  return (
    <nav aria-label="Setup progress">
      <p className="text-step--1 text-quiet md:hidden">
        Step {current + 1} of {steps.length}: <span className="text-ink">{steps[current]}</span>
      </p>
      <div className="mt-2 h-1 rounded-full bg-hair md:hidden" aria-hidden>
        <div className="h-1 rounded-full bg-brass transition-[width]" style={{ width: `${((current + 1) / steps.length) * 100}%` }} />
      </div>
      <ol className="hidden flex-col gap-1 md:flex">
        {steps.map((s, i) => (
          <li
            key={s}
            aria-current={i === current ? "step" : undefined}
            className={`flex items-baseline gap-3 rounded-lg px-3 py-2 ${i === current ? "bg-sheet text-ink" : i < current ? "text-quiet" : "text-quiet/70"}`}
          >
            <span className={`font-serif tabular-nums ${i === current ? "text-brass-deep" : ""}`}>{i + 1}</span>
            <span>{s}</span>
            {i < current && <span className="sr-only">(done)</span>}
          </li>
        ))}
      </ol>
    </nav>
  );
}
