import { MAX_VIDEO_BYTES, sniffVideo } from "@journal/vault";
import { stillOf } from "./photo-file.ts";

/*
 * Videos are stored exactly as they are. Converting them would take minutes
 * on a phone and cost quality. So, unlike photos, they keep what the camera
 * wrote into the file (place, time), encrypted with the rest.
 */

const PROBE_MS = 10_000;

export interface PreparedVideo {
  still: { full: Uint8Array; thumb: Uint8Array } | null;
  width: number;
  height: number;
  duration: number;
}

/** Check a video and take a still from it. A video this device can't play is still accepted, without a still. */
export async function prepareVideo(file: File): Promise<PreparedVideo> {
  const name = file.name ? `"${file.name}"` : "That video";
  if (file.size > MAX_VIDEO_BYTES) {
    throw new Error(`${name} is ${Math.ceil(file.size / 1024 / 1024)} MB. Videos can be up to ${MAX_VIDEO_BYTES / 1024 / 1024} MB. Trim it, then add it again.`);
  }
  if (!sniffVideo(new Uint8Array(await file.slice(0, 64).arrayBuffer()))) throw new Error(`${name} can't be added. Use an MP4, MOV or WebM video.`);

  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  const reached = (event: string) =>
    new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => reject(new Error("timeout")), PROBE_MS);
      video.addEventListener(event, () => (window.clearTimeout(timer), resolve()), { once: true });
      video.addEventListener("error", () => (window.clearTimeout(timer), reject(new Error("unplayable"))), { once: true });
    });
  const facts = () => ({ width: video.videoWidth, height: video.videoHeight, duration: Number.isFinite(video.duration) ? video.duration : 0 });
  try {
    const loaded = reached("loadeddata");
    video.src = url;
    video.load();
    await loaded;
    // Without the right decoder a browser may play only the sound: no picture size then.
    if (!video.videoWidth) return { still: null, ...facts() };
    const sought = reached("seeked");
    video.currentTime = Math.min(0.5, facts().duration / 2); // the very first frame is often black
    await sought;
    return { still: await stillOf(video), ...facts() };
  } catch {
    return { still: null, ...facts() };
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** 75 to "1:15". */
export function clock(seconds: number): string {
  const s = Math.max(1, Math.round(seconds));
  const pad = (n: number) => String(n).padStart(2, "0");
  return s >= 3600 ? `${Math.floor(s / 3600)}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${Math.floor(s / 60)}:${pad(s % 60)}`;
}
