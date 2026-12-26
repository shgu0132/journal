import { createContext, useContext, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { onBeforeLock } from "../state/pending-saves.ts";
import { Button } from "../ui/controls.tsx";
import type { Upload, VideoLibrary } from "./video-library.ts";

const Videos = createContext<VideoLibrary | null>(null);
export const useVideos = () => useContext(Videos);

const NONE: Upload[] = [];
const noSubscribe = () => () => {};

export function useUpload(key: string): Upload | undefined {
  const lib = useVideos();
  return useSyncExternalStore(lib?.subscribe ?? noSubscribe, lib?.uploads ?? (() => NONE)).find((u) => u.key === key);
}

/** Makes videos available below, and shows what's still being stored on every screen of the open journal. */
export function VideoProvider({ library, children }: { library: VideoLibrary; children: ReactNode }) {
  useEffect(() => onBeforeLock(async () => library.close()), [library]);
  return (
    <Videos.Provider value={library}>
      {children}
      <UploadStatus library={library} />
    </Videos.Provider>
  );
}

function UploadStatus({ library }: { library: VideoLibrary }) {
  const uploads = useSyncExternalStore(library.subscribe, library.uploads);
  const going = uploads.filter((u) => !u.error);
  const stopped = uploads.filter((u) => u.error);
  const busy = uploads.length > 0;

  // Closing the page now would leave the video incomplete: let the browser ask.
  useEffect(() => {
    if (!busy) return;
    const ask = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", ask);
    return () => window.removeEventListener("beforeunload", ask);
  }, [busy]);

  if (!busy) return null;
  const percent = Math.floor((going.reduce((n, u) => n + u.progress, 0) / Math.max(1, going.length)) * 100);
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 flex justify-center px-4 md:bottom-6">
      <div role="status" className="pointer-events-auto max-w-md rounded-lg bg-ink px-4 py-2.5 font-sans text-step--1 text-mist shadow-lg">
        {going.length > 0 ? (
          <>
            Adding {going.length === 1 ? "video" : `${going.length} videos`}, {percent}%. Keep the journal open until it's done.
          </>
        ) : (
          <span className="flex flex-wrap items-center gap-x-4">
            <span>
              {stopped.length === 1 ? "A video wasn't fully added." : `${stopped.length} videos weren't fully added.`} {stopped[0]!.error}
            </span>
            <Button variant="link" className="text-mist" onClick={() => stopped.forEach((u) => library.retry(u.key))}>
              Try again
            </Button>
          </span>
        )}
      </div>
    </div>
  );
}
