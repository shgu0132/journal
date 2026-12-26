import type { Platform } from "./types.ts";

export * from "./types.ts";

const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/**
 * The Tauri bridge in the desktop app; the tailnet server in a browser; the
 * in-memory demo in a dev browser tab (unless VITE_PLATFORM=web).
 */
export async function loadPlatform(): Promise<Platform> {
  if (inTauri) return (await import("./tauri.ts")).loadTauriPlatform();
  if (import.meta.env.DEV && import.meta.env.VITE_PLATFORM !== "web") return (await import("./demo.ts")).demoPlatform;
  return (await import("./web.ts")).webPlatform;
}
