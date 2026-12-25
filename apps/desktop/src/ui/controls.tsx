import { useId, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "plain" | "link";
  busy?: boolean;
};

export function Button({ variant = "plain", busy, className = "", children, disabled, ...rest }: ButtonProps) {
  const base =
    "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50";
  const look = {
    primary: "min-h-11 px-5 bg-brass text-on-brass hover:bg-brass-deep hover:text-sheet",
    plain: "min-h-11 px-5 border border-hair bg-sheet text-ink hover:border-quiet",
    link: "min-h-6 text-quiet underline decoration-hair underline-offset-4 hover:text-ink hover:decoration-quiet",
  }[variant];
  return (
    <button type="button" className={`${base} ${look} ${className}`} disabled={disabled || busy} aria-busy={busy} {...rest}>
      {children}
    </button>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  /** Narrow input for short codes; the label keeps the full width. */
  narrow?: boolean;
  hint?: ReactNode;
  error?: string | null;
};

export function Field({ label, hint, error, narrow, className = "", ...rest }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  return (
    <div className={`flex flex-col gap-1.5 ${className}`}>
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        aria-describedby={hint || error ? hintId : undefined}
        aria-invalid={error ? true : undefined}
        className={`min-h-11 rounded-lg border border-hair bg-sheet px-3.5 text-ink placeholder:text-quiet/70 focus:border-brass focus:outline-none aria-invalid:border-alarm ${narrow ? "max-w-48" : ""}`}
        {...rest}
      />
      {(error || hint) && (
        <p id={hintId} className={`text-step--1 ${error ? "text-alarm" : "text-quiet"}`} role={error ? "alert" : undefined}>
          {error || hint}
        </p>
      )}
    </div>
  );
}

export function Notice({ tone = "quiet", children }: { tone?: "quiet" | "alarm" | "calm"; children: ReactNode }) {
  const color = { quiet: "border-hair text-quiet", alarm: "border-alarm/50 text-alarm", calm: "border-calm/50 text-calm" }[tone];
  return (
    <div role={tone === "alarm" ? "alert" : "status"} className={`rounded-lg border-l-4 bg-sheet px-4 py-3 text-step--1 ${color}`}>
      {children}
    </div>
  );
}

/** Serif heading + optional lead paragraph, used at the top of each screen. */
export function ScreenTitle({ title, lead }: { title: string; lead?: ReactNode }) {
  return (
    <header className="mb-8">
      <h1 className="font-serif text-step-3 leading-tight tracking-tight sm:text-step-4" style={{ fontVariationSettings: '"opsz" 72' }}>
        {title}
      </h1>
      {lead && <p className="mt-3 max-w-[34rem] text-quiet">{lead}</p>}
    </header>
  );
}
