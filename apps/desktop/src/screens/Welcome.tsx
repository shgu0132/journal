import { Button } from "../ui/controls.tsx";

export function Welcome({ onCreate, onOpen, error }: { onCreate: () => void; onOpen: () => void; error?: string | null }) {
  return (
    <main className="mx-auto flex min-h-full w-full max-w-[38rem] flex-col justify-center px-6 py-16">
      <div className="mb-10 size-14 rounded-full border-2 border-brass" aria-hidden />
      <h1 className="font-serif text-step-4 leading-[1.1] tracking-tight sm:text-[3.4rem]" style={{ fontVariationSettings: '"opsz" 72' }}>
        A journal only you can open.
      </h1>
      <p className="mt-5 max-w-[30rem] text-step-1 leading-relaxed text-quiet">
        Write things down to see yourself more clearly. Every entry is encrypted on this device, and opening it takes your
        password and your YubiKey.
      </p>
      {error && <p className="mt-6 text-alarm" role="alert">{error}</p>}
      <div className="mt-10 flex flex-wrap gap-3">
        <Button variant="primary" onClick={onCreate}>
          Start a new journal
        </Button>
        <Button onClick={onOpen}>Open my journal</Button>
      </div>
    </main>
  );
}
