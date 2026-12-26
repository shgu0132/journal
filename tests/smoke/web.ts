import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { MIN_ARGON2 } from "@journal/crypto";
import { photosIn, videosIn } from "@journal/shared";
import { FileEntryStore, FileMediaStore, createVault, initVaultFolder, readVaultHeader, unlockWithYubiKey, type SlotFilter } from "@journal/vault";
import { NodeFs } from "@journal/vault/node";
import { FakeYubiKey } from "@journal/vault/testing";
import { buildApp } from "../../apps/server/src/app.ts";
import { PASSWORD, SECRET_PLACE, check, launch, samplePhoto, sampleVideo, watchErrors } from "./support.ts";

/*
 * The browser path, end to end: a vault made by "the desktop app" (a
 * challenge-response key), served by the real server from the built web app,
 * opened in Chrome/Edge with a virtual FIDO2 key that supports PRF.
 */
export async function webSmoke(): Promise<void> {
  console.log("Browser over the tailnet server");
  const dir = await mkdtemp(join(tmpdir(), "journal-smoke-web-"));
  const desktopKey = new FakeYubiKey("otp-hmac-sha1");
  const desktopSlots: SlotFilter = (s) => s.mode === "otp-hmac-sha1" || !s.rpId;
  const { session, recoveryKey } = await createVault({ password: PASSWORD, yubikeys: [desktopKey.enrollment("Desktop key")], kdf: MIN_ARGON2 });
  const fs = new NodeFs(dir);
  await initVaultFolder(fs, session.header);
  await new FileEntryStore(fs, session).create({
    title: "Written on the desktop",
    body: { type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text: "Hello from the app." }] }] },
    entryDate: new Date().toISOString(),
  });

  const app = await buildApp({ vaultDir: dir, webDir: resolve(import.meta.dirname, "dist"), allowedUsers: [] });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const port = (app.server.address() as { port: number }).port;
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    const errors = watchErrors(page);
    const workers: string[] = [];
    page.on("worker", (w) => workers.push(w.url()));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "usb", hasResidentKey: false, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
    });

    // localhost is a secure context with a valid WebAuthn RP ID, like the ts.net name.
    await page.goto(`http://localhost:${port}/`);
    await page.getByText("No YubiKey is set up for this browser yet").waitFor();
    check(true, "a new browser is told to set itself up");

    await page.getByRole("button", { name: "Set up this browser" }).click();
    await page.getByLabel("Recovery key").fill(recoveryKey);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByText("Add your YubiKey here").waitFor({ timeout: 30_000 });
    await page.getByLabel("Journal password").fill(PASSWORD);
    await page.getByLabel("Type it again").fill(PASSWORD);
    await page.getByRole("button", { name: "Add main key" }).click();
    await page.getByText("Main key added").waitFor({ timeout: 30_000 });
    await page.getByRole("button", { name: "Save password and keys" }).click();
    await page.getByText("Written on the desktop").first().waitFor({ timeout: 30_000 });
    check(true, "the recovery key sets up this browser and the desktop's entry opens");

    await page.getByRole("button", { name: "New entry" }).first().click();
    await page.getByLabel("Title", { exact: true }).fill("Written in the browser");
    await page.getByLabel("Entry", { exact: true }).click();
    await page.keyboard.type("Over Tailscale, from anywhere.");
    await page.getByText("Saved").waitFor();
    check(true, "a new entry saves through the server");

    const sample = await samplePhoto(page);
    check(sample.buffer.includes(SECRET_PLACE), "the sample photo carries a location");
    await page.getByLabel("Choose photos or videos").setInputFiles(sample);
    await page.locator(".photo img").waitFor({ timeout: 30_000 });
    check(true, "a photo is added, encrypted, stored and shown again");
    await page.locator(".photo img").click();
    await page.getByLabel("Photo caption").fill("Harbour at dusk");
    await page.getByRole("button", { name: "View photo full size" }).click();
    await page.getByRole("button", { name: "Close", exact: true }).click();
    await page.locator("dialog").waitFor({ state: "detached" });
    check(true, "the photo opens full size and closes");
    // A copied picture, pasted.
    await page.getByLabel("Entry", { exact: true }).locator("p").last().click();
    await page.evaluate(async () => {
      const c = document.createElement("canvas");
      c.width = c.height = 200;
      const blob = await new Promise<Blob>((r) => c.toBlob((b) => r(b!), "image/png")); // fully transparent
      const dt = new DataTransfer();
      dt.items.add(new File([blob], "sticker.png", { type: "image/png" }));
      document.querySelector(".prose-journal")!.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await page.waitForFunction(() => document.querySelectorAll(".photo img").length === 2);
    check(true, "a pasted picture is added too");
    await page.getByLabel("Choose photos or videos").setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not a picture") });
    await page.getByText("can't be opened here").waitFor();
    check(true, "a file that isn't a picture is refused with a reason");

    // A video, with the connection failing part of the way.
    const clip = await sampleVideo(page);
    await page.getByRole("button", { name: "New entry" }).first().click();
    await page.getByLabel("Title", { exact: true }).fill("With a video");
    const input = page.getByLabel("Choose photos or videos");
    await input.setInputFiles({ name: "fake.mov", mimeType: "video/quicktime", buffer: Buffer.from("<html>not a video") });
    await page.getByText("can't be added. Use an MP4").waitFor();
    check(true, "a file that isn't a video is refused with a reason");
    let puts = 0;
    const cut = (r: import("playwright-core").Route) => (r.request().method() === "PUT" && (r.request().postData()?.length ?? 0) > 1_000_000 && ++puts > 1 ? r.abort() : r.continue());
    await page.route("**/api/vault/file?path=media*", cut);
    await input.setInputFiles(clip);
    await page.getByText("A video wasn't fully added.").waitFor({ timeout: 30_000 });
    check(await page.getByText("Not fully added", { exact: true }).isVisible(), "a video that stops half way says so");
    await page.unroute("**/api/vault/file?path=media*", cut);
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByText("wasn't fully added").waitFor({ state: "detached", timeout: 30_000 });
    await page.getByText("Keep the journal open").waitFor({ state: "detached", timeout: 30_000 });
    check(true, "and carries on when asked");
    errors.splice(0, errors.length, ...errors.filter((e) => !e.includes("ERR_FAILED"))); // the failures made above

    // Locking straight after typing must not lose the last words.
    await page.getByRole("button", { name: "New entry" }).first().click();
    await page.getByLabel("Title", { exact: true }).fill("Typed just before locking");

    await page.getByRole("button", { name: "Lock" }).first().click();
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByText("Written in the browser").first().waitFor({ timeout: 30_000 });
    await page.getByText("Typed just before locking").first().waitFor();
    check(true, "an entry typed right before locking is saved");
    await page.getByRole("button", { name: /Written in the browser/ }).click();
    await page.waitForFunction(() => document.querySelectorAll(".photo img").length === 2);
    check((await page.getByLabel("Photo caption").first().inputValue()) === "Harbour at dusk", "photos and captions are back after unlocking");
    check(true, "the browser unlocks again with password and key");
    await page.getByRole("button", { name: /With a video/ }).click();
    await page.getByRole("button", { name: "Play video" }).click();
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>(".video video")?.currentTime ?? 0) > 0.2, undefined, { timeout: 30_000 });
    check(true, "the video plays after unlocking, under the server's CSP");
    check(workers.some((w) => w.includes("argon2.worker")), "the password is stretched in a worker, under the server's CSP");
    check(errors.length === 0, `no console errors${errors.length ? ": " + errors.join(" | ") : ""}`);

    // A newer version on the server: an open tab offers it, and gets it by locking.
    const swap = (s: string) => s.replace(/\/assets\/index-[\w-]+\.js/, "/assets/index-NEWER.js");
    let served = false;
    await page.route(/\/$/, async (r) => {
      const res = await r.fetch();
      await r.fulfill({ response: res, body: swap(await res.text()) });
    });
    const script = await page.evaluate(() => document.querySelector<HTMLScriptElement>("script[src]")!.src);
    await page.route("**/assets/index-NEWER.js", async (r) => (served ? r.fulfill({ response: await r.fetch({ url: script }) }) : r.fulfill({ status: 404 })));
    const comeBack = () => page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await comeBack();
    await page.waitForTimeout(800);
    check((await page.getByText("A new version of Journal is ready").count()) === 0, "a new version the server can't deliver yet is ignored");
    served = true;
    await comeBack();
    await page.getByText("A new version of Journal is ready").waitFor();
    await page.getByRole("button", { name: "Lock and update" }).click();
    await page.waitForFunction(() => !!document.querySelector("script[src*='index-NEWER']"));
    await page.getByLabel("Password").waitFor();
    let loads = 0;
    page.on("load", () => loads++);
    await comeBack();
    await page.waitForTimeout(800);
    check(loads === 0, "an open tab moves to the new version once, when it locks");

    // The desktop key still opens the vault and sees the browser's entry.
    const header = await readVaultHeader(fs);
    const again = await unlockWithYubiKey(header, PASSWORD, desktopKey, desktopSlots);
    const all = (await new FileEntryStore(fs, again).load()).entries;
    const titles = all.map((e) => e.title);
    const [photo, sticker] = photosIn(all.find((e) => e.title === "Written in the browser")!.body);
    const media = new FileMediaStore(fs, again);
    const full = await media.get(photo!.media);
    const thumb = await media.get(photo!.thumb);
    check(photo!.width === 2048 && photo!.height === 1365, "photos are scaled down to 2048 pixels");
    check(!Buffer.from(full.bytes).includes(SECRET_PLACE) && !Buffer.from(thumb.bytes).includes(SECRET_PLACE), "the location is stripped from the stored photo");
    check((await media.get(sticker!.media)).type === "image/webp", "transparent pictures stay transparent");
    const [video] = videosIn(all.find((e) => e.title === "With a video")!.body);
    const pieces = await Promise.all(video!.parts.map((id) => media.getPart(id)));
    check(pieces.length === 2 && Buffer.concat(pieces).equals(clip.buffer), "the video is stored in pieces, unchanged");
    check(!(await fs.readText(`media/${video!.parts[1]}.jmed`)).includes(clip.buffer.subarray(-3000).toString("base64").slice(0, 100)), "the pieces are encrypted");
    check(titles.includes("Written in the browser") && titles.includes("Written on the desktop"), "the desktop key still works and reads both entries");
    check(header.slots.some((s) => s.kind === "password+yubikey" && s.rpId === "localhost"), "the browser's key is bound to its host name");
  } finally {
    await browser.close();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}
