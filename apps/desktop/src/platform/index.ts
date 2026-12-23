import type { Platform } from "./types.ts";

export * from "./types.ts";

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The Tauri bridge in the app; the in-memory demo only in a dev browser tab. */
export async function loadPlatform(): Promise<Platform> {
  if (inTauri) return (await import("./tauri.ts")).tauriPlatform;
  if (import.meta.env.DEV) return (await import("./demo.ts")).demoPlatform;
  throw new Error("Journal must run inside its desktop app.");
}
