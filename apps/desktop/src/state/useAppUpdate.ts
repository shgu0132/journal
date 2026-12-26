import { useEffect, useState } from "react";
import type { Platform } from "../platform/index.ts";

/**
 * Keeps a browser tab on the server's version of the app. While the journal is
 * locked the page just reloads. While it's open, returns true so the user can
 * be told; it then updates at the next lock.
 */
export function useAppUpdate(platform: Platform | null, locked: boolean): boolean {
  const [ready, setReady] = useState(false);
  const updates = platform?.updates;

  useEffect(() => {
    if (!updates) return;
    const check = () => {
      if (document.visibilityState === "visible") void updates.ready().then(setReady);
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [updates, locked]);

  useEffect(() => {
    if (!updates || !ready || !locked) return;
    // Never under someone's fingers: a password being typed is left alone.
    const typing = [...document.querySelectorAll<HTMLInputElement>("input")].some((i) => i.value !== "");
    if (!typing) void updates.load();
  }, [updates, ready, locked]);

  return ready;
}
