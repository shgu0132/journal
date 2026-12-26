import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { importSmoke } from "./import.ts";
import { findBrowser } from "./support.ts";
import { UI_PARTS, uiSmoke } from "./ui.ts";
import { webSmoke } from "./web.ts";

/*
 * Layer 3: smoke tests of the built app in a real browser.
 *   npm run smoke            (builds first, into its own folder: a running server keeps its files)
 *   node tests/smoke/run.ts web phone    only those parts, on the last build
 *                              (web, import, phone, tablet, desktop, dark; parts can run at the same time)
 *   SMOKE_SHOTS=./shots npm run smoke   keeps screenshots
 */

if (!findBrowser()) {
  console.error("No Chrome or Edge found. Set SMOKE_BROWSER to a Chromium-based browser.");
  process.exit(1);
}
if (!existsSync(resolve(import.meta.dirname, "dist/index.html"))) {
  console.error("Build the web app first: npm run smoke does it");
  process.exit(1);
}

const started = Date.now();
try {
  const only = process.argv.slice(2);
  const unknown = only.filter((p) => p !== "web" && p !== "import" && !UI_PARTS.includes(p));
  if (unknown.length) throw new Error(`Unknown part: ${unknown.join(", ")}`);
  if (!only.length || only.includes("web")) await webSmoke();
  if (!only.length || only.includes("import")) await importSmoke();
  const ui = only.length ? UI_PARTS.filter((p) => only.includes(p)) : UI_PARTS;
  if (ui.length) await uiSmoke(ui);
  console.log(`\nSmoke tests passed in ${Math.round((Date.now() - started) / 1000)} s.`);
} catch (e) {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
