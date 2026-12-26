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

export const SECRET_PLACE = "GPS-51.5007N-0.1246W";

/** A JPEG drawn in the page, with a made-up location in its EXIF block, like a phone photo. */
export async function samplePhoto(page: Page, width = 3000, height = 2000): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const b64 = await page.evaluate(
    ([w, h]) => {
      const c = document.createElement("canvas");
      c.width = w!;
      c.height = h!;
      const g = c.getContext("2d")!;
      const sky = g.createLinearGradient(0, 0, 0, h!);
      sky.addColorStop(0, "#7fa6c4");
      sky.addColorStop(0.6, "#f0cfa0");
      sky.addColorStop(0.61, "#3f6470");
      sky.addColorStop(1, "#1f3a44");
      g.fillStyle = sky;
      g.fillRect(0, 0, w!, h!);
      g.fillStyle = "#fff3d6";
      g.beginPath();
      g.arc(w! * 0.68, h! * 0.45, h! * 0.07, 0, 7);
      g.fill();
      return c.toDataURL("image/jpeg", 0.9).split(",")[1]!;
    },
    [width, height],
  );
  const jpeg = Buffer.from(b64, "base64");
  const exif = Buffer.from(`Exif\0\0${SECRET_PLACE}`);
  const head = Buffer.from([0xff, 0xe1, 0, exif.length + 2]);
  return { name: "harbour.jpg", mimeType: "image/jpeg", buffer: Buffer.concat([jpeg.subarray(0, 2), head, exif, jpeg.subarray(2)]) };
}

/** A two-second MP4 recorded in the page, padded past 5 MB so it is stored in more than one piece. */
export async function sampleVideo(page: Page): Promise<{ name: string; mimeType: string; buffer: Buffer }> {
  const b64 = await page.evaluate(async () => {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 360;
    const g = c.getContext("2d")!;
    const rec = new MediaRecorder(c.captureStream(25), { mimeType: "video/mp4" });
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((r) => (rec.onstop = r));
    rec.start();
    const from = performance.now();
    while (performance.now() - from < 2000) {
      const t = (performance.now() - from) / 2000;
      g.fillStyle = "#3f6470";
      g.fillRect(0, 0, 640, 360);
      g.fillStyle = "#f0cfa0";
      g.beginPath();
      g.arc(80 + 480 * t, 180, 50, 0, 7);
      g.fill();
      await new Promise((r) => setTimeout(r, 30));
    }
    rec.stop();
    await stopped;
    const bytes = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let s = "";
    for (const b of bytes) s += String.fromCharCode(b);
    return btoa(s);
  });
  const filler = Buffer.alloc(5 * 1024 * 1024, 7); // a "free" box: players skip it
  filler.writeUInt32BE(filler.length, 0);
  filler.write("free", 4, "latin1");
  return { name: "waves.mp4", mimeType: "video/mp4", buffer: Buffer.concat([Buffer.from(b64, "base64"), filler]) };
}
