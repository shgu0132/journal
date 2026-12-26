import { useEffect, useRef } from "react";
import { ADDING, PLAYING } from "./activity.ts";

const ACTIVITY = ["pointerdown", "keydown", "wheel", "touchstart", PLAYING, ADDING] as const;
/** Hidden (minimised, other app in front on mobile) this long also locks. */
const HIDDEN_LIMIT_MS = 60_000;

/** Calls `onLock` after `minutes` without input, or after the app is hidden for a minute. */
export function useAutoLock(active: boolean, minutes: number, onLock: () => void) {
  const lockRef = useRef(onLock);
  lockRef.current = onLock;

  useEffect(() => {
    if (!active) return;
    let timer = 0;
    let hiddenAt = 0;
    const arm = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => lockRef.current(), minutes * 60_000);
    };
    const onVisibility = () => {
      if (document.hidden) hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > HIDDEN_LIMIT_MS) lockRef.current();
      else arm();
    };
    const onAdding = () => {
      if (hiddenAt) hiddenAt = Date.now();
    };
    arm();
    window.addEventListener(ADDING, onAdding);
    for (const ev of ACTIVITY) window.addEventListener(ev, arm, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(ADDING, onAdding);
      for (const ev of ACTIVITY) window.removeEventListener(ev, arm);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, minutes]);
}
