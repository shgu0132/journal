import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright-core";

/** Chrome or Edge on this machine (SMOKE_BROWSER overrides). Playwright's own browsers aren't needed. */
export function findBrowser(): string | null {
  const candidates = [
    process.env.SMOKE_BROWSER,
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Microsoft/Edge/Application/msedge.exe",
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/microsoft-edge",
  ];
  return candidates.find((p): p is string => !!p && existsSync(p)) ?? null;
}

export async function launch(): Promise<Browser> {
  const executablePath = findBrowser();
  if (!executablePath) throw new Error("No Chrome or Edge found. Set SMOKE_BROWSER to a Chromium-based browser.");
  return chromium.launch({ executablePath });
}

/** Collect console errors and page crashes; a smoke run fails on any. */
export function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  return errors;
}

export function check(ok: unknown, what: string): void {
  if (!ok) throw new Error(`Smoke check failed: ${what}`);
  console.log(`  ok  ${what}`);
}

export const PASSWORD = "river lantern copper meadow";
