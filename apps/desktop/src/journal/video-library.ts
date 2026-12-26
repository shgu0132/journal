import { VaultLockedError, VIDEO_PART_BYTES, sniffVideo, type MediaStore } from "@journal/vault";
import type { VideoAttrs } from "@journal/shared";
import { markAdding } from "../state/activity.ts";

const TRIES = 3;
/** Pieces fetched at the same time when a video is opened. */
const PARALLEL = 3;

export interface Upload {
  /** The first piece's id, which names the video. */
  key: string;
  /** 0 to 1. */
  progress: number;
  /** Why it stopped, or null while it's going. */
  error: string | null;
}

interface Job extends Upload {
  file: File;
  parts: string[];
  done: number;
}

/**
 * Stores and fetches videos for one unlocked session. A video is placed in
 * the entry first and stored in the background, one piece at a time, so
 * writing goes on meanwhile and a dropped connection can be picked up again.
 */
export class VideoLibrary {
  private readonly store: MediaStore;
  private readonly retryMs: number;
  private jobs: Job[] = [];
  private shown: Upload[] = [];
  private running = false;
  private closed = false;
  private readonly listeners = new Set<() => void>();

  constructor(store: MediaStore, retryMs = 1000) {
    this.store = store;
    this.retryMs = retryMs;
  }

  /** Start storing `file`; returns what the entry needs to find it. */
  add(file: File): Pick<VideoAttrs, "parts" | "size"> {
    const parts = Array.from({ length: Math.ceil(file.size / VIDEO_PART_BYTES) }, () => crypto.randomUUID() as string);
    this.jobs.push({ key: parts[0]!, file, parts, done: 0, progress: 0, error: null });
    this.changed();
    void this.run();
    return { parts, size: file.size };
  }

  /** Carry on with a video that stopped. */
  retry(key: string): void {
    const job = this.jobs.find((j) => j.key === key);
    if (!job?.error) return;
    job.error = null;
    this.changed();
    void this.run();
  }

  /** Stop storing a video. Pieces already stored are cleared later, like any unused file. */
  cancel(key: string): void {
    this.jobs = this.jobs.filter((j) => j.key !== key);
    this.changed();
  }

  /** The journal is locking. */
  close(): void {
    this.closed = true;
    this.jobs = [];
    this.changed();
  }

  /** The original file, while it's still being stored. */
  local(key: string): File | null {
    return this.jobs.find((j) => j.key === key)?.file ?? null;
  }

  readonly uploads = (): Upload[] => this.shown;
  readonly subscribe = (f: () => void): (() => void) => {
    this.listeners.add(f);
    return () => this.listeners.delete(f);
  };

  /** The whole video, decrypted, in memory. */
  async load({ parts, size }: Pick<VideoAttrs, "parts" | "size">, onProgress: (p: number) => void, signal: AbortSignal): Promise<Blob> {
    const pieces: BlobPart[] = new Array(parts.length);
    let type = "";
    let next = 0;
    let done = 0;
    let bytes = 0;
    const worker = async () => {
      while (next < parts.length) {
        const i = next++;
        const piece = await this.store.getPart(parts[i]!);
        signal.throwIfAborted();
        if (i === 0) type = sniffVideo(piece) ?? "";
        bytes += piece.length;
        pieces[i] = new Blob([piece]);
        onProgress(++done / parts.length);
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, parts.length) }, worker));
    if (!type || bytes !== size) throw new Error("This video is damaged and can't be shown.");
    return new Blob(pieces, { type });
  }

  private changed(): void {
    this.shown = this.jobs.map(({ key, progress, error }) => ({ key, progress, error }));
    this.listeners.forEach((f) => f());
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      for (let job; (job = this.jobs.find((j) => !j.error)); ) await this.storeNext(job);
    } finally {
      this.running = false;
    }
  }

  private async storeNext(job: Job): Promise<void> {
    if (job.done === job.parts.length) {
      this.cancel(job.key); // finished: nothing left to do for it
      return;
    }
    const at = job.done * VIDEO_PART_BYTES;
    for (let attempt = 1; ; attempt++) {
      try {
        const piece = new Uint8Array(await job.file.slice(at, at + VIDEO_PART_BYTES).arrayBuffer());
        await this.store.putPart(job.parts[job.done]!, piece);
        break;
      } catch (e) {
        if (this.closed || !this.jobs.includes(job)) return;
        if (attempt === TRIES || e instanceof VaultLockedError) {
          job.error = e instanceof Error ? e.message : "It couldn't be stored.";
          this.changed();
          return;
        }
        await new Promise((r) => setTimeout(r, this.retryMs * attempt));
      }
    }
    job.done++;
    job.progress = job.done / job.parts.length;
    markAdding();
    this.changed();
  }
}
