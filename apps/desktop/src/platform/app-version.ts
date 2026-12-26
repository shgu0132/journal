/*
 * A browser tab can stay open for days, running the version of the app it was
 * opened with. These tell it when the server has a newer one.
 */

/** The built files a page loads ("/assets/index-<hash>.js" and its styles). */
export function assetsIn(html: string): string[] {
  return [...html.matchAll(/\b(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]!);
}

const TRIED = "journal.updateTried";

/** Files of a newer version the server has ready, or null if this page is current (or it can't be told). */
async function newerFiles(): Promise<string | null> {
  const res = await fetch("/", { cache: "no-store" });
  if (!res.ok) return null;
  const files = assetsIn(await res.text());
  const loaded = new Set([...document.querySelectorAll("script[src], link[href]")].map((el) => el.getAttribute("src") ?? el.getAttribute("href")));
  if (!files.length || files.every((f) => loaded.has(f))) return null;
  const id = files.join(" ");
  if (sessionStorage.getItem(TRIED) === id) return null; // reloading didn't help; don't loop
  // Built but not served yet (the server needs a restart): moving now would show a blank page.
  const ready = await Promise.all(files.map(async (f) => (await fetch(f, { method: "HEAD", cache: "no-store" })).ok));
  return ready.every(Boolean) ? id : null;
}

export async function updateReady(): Promise<boolean> {
  try {
    return (await newerFiles()) !== null;
  } catch {
    return false; // offline: ask again later
  }
}

export async function loadUpdate(): Promise<void> {
  const id = await newerFiles().catch(() => null);
  if (!id) return;
  sessionStorage.setItem(TRIED, id);
  location.reload();
}
