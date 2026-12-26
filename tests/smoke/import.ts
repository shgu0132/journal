import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Page } from "playwright-core";
import { MIN_ARGON2 } from "@journal/crypto";
import { attachmentsIn, type Entry } from "@journal/shared";
import { FileEntryStore, createVault, initVaultFolder } from "@journal/vault";
import { NodeFs } from "@journal/vault/node";
import { FakeYubiKey } from "@journal/vault/testing";
import { buildApp } from "../../apps/server/src/app.ts";
import { PASSWORD, check, launch, samplePhoto, sampleVideo, watchErrors } from "./support.ts";

/** A throwaway journal behind the real server, open in the browser. */
export async function withServedJournal(work: (page: Page, load: () => Promise<Entry[]>, errors: string[]) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "journal-smoke-import-"));
  const { session, recoveryKey } = await createVault({ password: PASSWORD, yubikeys: [new FakeYubiKey("otp-hmac-sha1").enrollment("Desktop key")], kdf: MIN_ARGON2 });
  const fs = new NodeFs(dir);
  await initVaultFolder(fs, session.header);
  const app = await buildApp({ vaultDir: dir, webDir: resolve(import.meta.dirname, "dist"), allowedUsers: [] });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 820 } });
    page.setDefaultTimeout(20_000);
    const errors = watchErrors(page);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", {
      options: { protocol: "ctap2", transport: "usb", hasResidentKey: false, hasUserVerification: true, isUserVerified: true, hasPrf: true, automaticPresenceSimulation: true },
    });
    await page.goto(`http://localhost:${(app.server.address() as { port: number }).port}/`);
    await page.getByRole("button", { name: "Set up this browser" }).click();
    await page.getByLabel("Recovery key").fill(recoveryKey);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByLabel("Journal password").fill(PASSWORD);
    await page.getByLabel("Type it again").fill(PASSWORD);
    await page.getByRole("button", { name: "Add main key" }).click();
    await page.getByText("Main key added").waitFor();
    await page.getByRole("button", { name: "Save password and keys" }).click();
    await page.getByText("Nothing here yet.").waitFor();
    await work(page, async () => (await new FileEntryStore(fs, session).load()).entries, errors);
  } finally {
    await browser.close();
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
}

export async function chooseExport(page: Page, folder: string): Promise<void> {
  await page.getByRole("button", { name: "Settings" }).filter({ visible: true }).click();
  await page.getByRole("button", { name: "Import from Apple Journal" }).click();
  await page.getByLabel("Exported folder").setInputFiles(folder);
}

/** Entries written the way Apple's export writes them, odd nesting included. */
const page = (heading: string, title: string, assets: string, body: string, css = "") => `<!DOCTYPE html><html><head><style>
p.p1 {margin: 0.0px} span.s2 {font-weight: normal} span.s3 {font-weight: bold} span.s4 {font-weight: normal; text-decoration: line-through}${css}</style></head>
<body><p class="p1"><span class="s1"><div class='pageContainer'><div class="pageHeader">${heading}</div><div class="assetGrid">${assets}</div><div class='title'>${title}</div><div class='bodyText'></span></p>${body}<p class="p1"><span class="s1"></div></div></span></p></body></html>`;
const asset = (id: string, type: string, inner: string) => `<div id="${id}" class="gridItem assetType_${type} " >${inner}</div>`;
const img = (file: string) => `<img src="../Resources/${file}" class="asset_image"/>`;
const P = (s: string) => `<p class="p2"><span class="s2">${s}</span></p>`;

export async function importSmoke(): Promise<void> {
  console.log("Import from Apple Journal");
  const root = await mkdtemp(join(tmpdir(), "journal-smoke-apple-"));
  const out = join(root, "AppleJournalEntries");
  try {
    await withServedJournal(async (tab, load, errors) => {
      await mkdir(join(out, "Entries"), { recursive: true });
      await mkdir(join(out, "Resources"));
      const put = (name: string, data: string | Buffer) => writeFile(join(out, name), data);
      await put("Resources/PIC.jpg", (await samplePhoto(tab, 900, 600)).buffer);
      await put("Resources/CLIP.mov", (await sampleVideo(tab)).buffer);
      await put("Resources/MIND.json", JSON.stringify({ labels: "Hopeful, Calm", associations: "Family" }));
      await put("Resources/MAP.json", JSON.stringify({ visits: [{ placeName: "Old Harbour", latitude: 51.5, longitude: -0.1 }] }));
      await put(
        "Entries/2025-03-15_Day_out.html",
        page(
          "Sunday, 16 March 2025",
          "Day out &amp; about",
          asset("MIND", "stateOfMind", '<div class="gridItemOverlayText gridItemOverlayHeader">Hopeful and Calm</div>') +
            asset("MAP", "multiPinMap", img("MAP.heic")) +
            asset("PIC", "livePhoto", img("PIC.jpg")) +
            asset("GONE", "photo", img("GONE.heic")) +
            asset("V", "video", '<video class="asset_video" controls><source src="../Resources/CLIP.mov" type="video/mp4">No video</video><div class="durationText">0:02</div>'),
          `${P('Plain, <span class="s3">bold</span> and <span class="s4">struck</span>.')}<p class="p3"><span class="s2"></span><br></p>${P('<a href="javascript:alert(1)">bad</a> <a href="https://example.com/">good</a><img src=x onerror="window.pwned=1"><script>window.pwned=1</script>')}
          <ul class="ul1"><li class="li2"><span class="s2">One</span></li><ul><li><span class="s2">Inside one</span></li></ul><li class="li2"><span class="s2">Two</span></li></ul>`,
        ),
      );
      await put("Entries/2026-02-20.html", page("Friday, 20 February 2026", "", "", P("No title here.")));
      await put("Entries/2026-02-21_Third.html", page("Saturday, 21 February 2026", "Third", "", P("Third one.")));
      await put("index.html", '<body><a href="Entries/2025-03-15_Day_out.html">a</a><a href="Entries/2026-02-20.html">b</a><a href="Entries/2026-02-21_Third.html">c</a><a href="Entries/2026-03-01_Left%20out.html">d</a></body>');

      await chooseExport(tab, join(out, "Resources"));
      await tab.getByText("No Apple Journal entries were found there").waitFor();
      check(true, "the wrong folder is explained");
      await tab.getByLabel("Exported folder").setInputFiles(out);
      await tab.getByText("3 new entries, with 1 photo and 1 video.").waitFor();
      check((await tab.getByText("1 more entry not in this folder").count()) === 1 && (await tab.getByText("1 photo or video is missing").count()) === 1, "the review says what's there and what's missing");
      if (process.env.SMOKE_SHOTS) await tab.screenshot({ path: join(process.env.SMOKE_SHOTS, "import-review.png") });
      check((await load()).length === 0, "nothing is saved before Import is pressed");
      await tab.getByRole("button", { name: "Import 3 entries" }).click();
      await tab.getByText("3 entries imported.", { exact: true }).waitFor({ timeout: 60_000 });

      const entries = await load();
      const first = entries.find((e) => e.title === "Day out & about")!;
      const body = JSON.stringify(first.body);
      check(new Date(first.entryDate).getDate() === 16, "the day is the one in the heading");
      check(first.mood === "pleasant" && first.tags.join() === "Hopeful,Calm,Family" && first.location?.label === "Old Harbour", "mood, tags and place come along");
      check(attachmentsIn(first.body).map((a) => a.kind).join() === "photo,video", "the photo and the video come along");
      check(body.includes('"text":"bold","marks":[{"type":"bold"}]') && body.includes('"text":"struck","marks":[{"type":"strike"}]'), "bold and struck-through text stay so");
      check(body.includes("https://example.com/") && !/javascript:|pwned|onerror/.test(body) && !(await tab.evaluate(() => "pwned" in window)), "safe links stay, and nothing in the files can run");
      check(body.includes("1 photo or video missing from the export"), "the entry notes the missing photo");
      check(entries.length === 3 && entries.some((e) => e.title === "" && JSON.stringify(e.body).includes("No title here.")), "entries without a title come along");

      await tab.getByRole("button", { name: "Done" }).click();
      await tab.getByRole("button", { name: /Day out & about/ }).click();
      await tab.locator(".photo img").first().waitFor();
      check((await tab.locator(".prose-journal li li").textContent())?.trim() === "Inside one", "lists inside lists open in the editor");

      // File two of them together.
      await tab.getByRole("button", { name: "Select", exact: true }).click();
      await tab.getByRole("checkbox", { name: /Third/ }).click();
      await tab.getByRole("checkbox", { name: /Untitled/ }).click();
      await tab.getByText("2 selected").waitFor();
      if (process.env.SMOKE_SHOTS) await tab.screenshot({ path: join(process.env.SMOKE_SHOTS, "import-select.png") });
      await tab.getByLabel("Move to category").selectOption("New category…");
      await tab.keyboard.type("Winter");
      await tab.keyboard.press("Enter");
      await tab.getByText("2 entries in Winter.").waitFor();
      check((await load()).filter((e) => e.category === "Winter").length === 2, "several entries can be filed at once");
      await tab.getByRole("button", { name: "Select all 3" }).click();
      await tab.getByLabel("Move to category").selectOption("No category");
      await tab.getByText("3 entries without a category.").waitFor();
      check((await load()).every((e) => !e.category), "and taken out again");
      await tab.getByRole("button", { name: "Done" }).click();

      // The same export again, now with one more entry.
      await put("Entries/2026-03-01_Left out.html", page("Sunday, 1 March 2026", "Left out", "", P("Late.")));
      await chooseExport(tab, out);
      await tab.getByText("3 entries already imported will be skipped.").waitFor();
      await tab.getByRole("button", { name: "Import 1 entry" }).click();
      await tab.getByText("1 entry imported.", { exact: true }).waitFor();
      check((await load()).length === 4, "importing again adds only what's new");
      check(errors.length === 0, `no console errors${errors.length ? ": " + errors.join(" | ") : ""}`);
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
