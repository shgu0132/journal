import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Attachment } from "@journal/shared";
import { MediaError, type MediaStore } from "@journal/vault";
import { IconPlay } from "../ui/icons.tsx";

/** Decrypted pictures for this session, as blob: addresses. Emptied when the journal locks. */
export class PhotoCache {
  private readonly urls = new Map<string, Promise<string>>();
  readonly store: MediaStore;

  constructor(store: MediaStore) {
    this.store = store;
  }

  url(id: string): Promise<string> {
    let p = this.urls.get(id);
    if (!p) {
      p = this.store.get(id).then(({ bytes, type }) => URL.createObjectURL(new Blob([bytes], { type })));
      this.urls.set(id, p);
      // Don't remember failures: the file may still be syncing.
      p.catch(() => this.urls.delete(id));
    }
    return p;
  }

  clear(): void {
    for (const p of this.urls.values()) p.then(URL.revokeObjectURL, () => {});
    this.urls.clear();
  }
}

const Photos = createContext<PhotoCache | null>(null);

export const PhotoProvider = ({ cache, children }: { cache: PhotoCache; children: ReactNode }) => <Photos.Provider value={cache}>{children}</Photos.Provider>;

type Loaded = { url: string | null; problem: string | null; retry: () => void };

export function usePhoto(id: string | null): Loaded {
  const cache = useContext(Photos);
  const [state, setState] = useState<{ url: string | null; problem: string | null }>({ url: null, problem: null });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!cache || !id) return;
    let live = true;
    cache.url(id).then(
      (url) => live && setState({ url, problem: null }),
      (e: unknown) =>
        live &&
        setState({
          url: null,
          problem:
            e instanceof MediaError && e.kind === "missing"
              ? "This photo isn't here yet. It may still be syncing."
              : e instanceof MediaError
                ? "This photo is damaged and can't be shown."
                : "This photo couldn't be loaded.",
        }),
    );
    return () => {
      live = false;
    };
  }, [cache, id, attempt]);
  return { ...state, retry: () => setAttempt((n) => n + 1) };
}

/** A small square preview. Decrypted only once it scrolls near the screen. */
export function PhotoThumb({ id, alt = "", className = "" }: { id: string; alt?: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const [near, setNear] = useState(false);
  const { url } = usePhoto(near ? id : null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const seen = new IntersectionObserver((es) => es.some((e) => e.isIntersecting) && setNear(true), { rootMargin: "300px" });
    seen.observe(el);
    return () => seen.disconnect();
  }, []);
  return (
    <span ref={box} className={`block shrink-0 overflow-hidden rounded-md bg-hair/60 ${className}`}>
      {url && <img src={url} alt={alt} draggable={false} className="size-full object-cover" />}
    </span>
  );
}

/** A photo or video in a list. Videos carry a play mark, also when there is no still to show. */
export function AttachmentThumb({ item, alt, className = "" }: { item: Attachment; alt?: string; className?: string }) {
  if (item.kind === "photo") return <PhotoThumb id={item.thumb} {...(alt !== undefined ? { alt } : {})} className={className} />;
  return (
    <span className={`relative block shrink-0 ${className}`} role="img" aria-label={alt || "Video"}>
      {item.thumb ? <PhotoThumb id={item.thumb} className="size-full" /> : <span className="block size-full rounded-md bg-hair/60" />}
      <span className="absolute inset-0 m-auto grid size-6 place-items-center rounded-full bg-ink/75 text-mist">
        <IconPlay className="size-3.5" />
      </span>
    </span>
  );
}
