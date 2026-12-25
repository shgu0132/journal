import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { findBrowser } from "./support.ts";
import { uiSmoke } from "./ui.ts";
import { webSmoke } from "./web.ts";

/*
 * Layer 3: smoke tests of the built app in a real browser.
 *   npm run smoke            (builds first)
 *   SMOKE_SHOTS=./shots npm run smoke   keeps screenshots
 */

if (!findBrowser()) {
  console.error("No Chrome or Edge found. Set SMOKE_BROWSER to a Chromium-based browser.");
  process.exit(1);
}
if (!existsSync(resolve(import.meta.dirname, "../../apps/desktop/dist/index.html"))) {
  console.error("Build the web app first: npm run build");
  process.exit(1);
}

const started = Date.now();
try {
  await webSmoke();
  await uiSmoke();
  console.log(`\nSmoke tests passed in ${Math.round((Date.now() - started) / 1000)} s.`);
} catch (e) {
  console.error(`\n${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
