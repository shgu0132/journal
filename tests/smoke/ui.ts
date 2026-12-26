import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import type { Page } from "playwright-core";
import { createServer } from "vite";
import { PASSWORD, check, launch, samplePhoto, sampleVideo, watchErrors } from "./support.ts";

/*
 * The interface at phone, tablet and desktop widths and in dark mode, on the
 * in-memory demo (a dev build with a software YubiKey; nothing touches disk).
 * Set SMOKE_SHOTS to a folder to keep screenshots.
 */

const pad = (n: number) => String(n).padStart(2, "0");
const daysAgo = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

async function createJournal(page: Page, url: string) {
  await page.goto(url);
  await page.getByRole("button", { name: "Start a new journal" }).click();
  await page.getByRole("button", { name: "Choose folder" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Type it again").fill(PASSWORD);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Add main key" }).click();
  await page.getByText("Main key added").waitFor();
  await page.getByRole("button", { name: "Create journal" }).click();
  await page.getByRole("button", { name: "Continue with one key" }).click();
  await page.getByText("Write down your recovery key").waitFor({ timeout: 30_000 });
  const groups = await page.locator("p[aria-label^='Recovery key'] span").allTextContents();
  await page.getByLabel("To confirm, type the last group").fill(groups.at(-1)!);
  await page.getByRole("button", { name: "I've stored it safely" }).click();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await page.getByText("Nothing here yet.").waitFor();
}

async function write(page: Page, e: { title: string; text: string; day: string; mood: string; tags: string[]; bookmark?: boolean; bold?: string }) {
  await page.getByRole("button", { name: "New entry" }).first().click();
  await page.locator('input[type="date"]').fill(e.day);
  await page.getByLabel("Title", { exact: true }).fill(e.title);
  await page.getByLabel("Entry", { exact: true }).click();
  await page.keyboard.type(e.text);
  if (e.bold) {
    await page.keyboard.press("Enter");
    await page.keyboard.press("Control+b");
    await page.keyboard.type(e.bold);
    await page.keyboard.press("Control+b");
  }
  await page.getByRole("radio", { name: e.mood, exact: true }).click();
  for (const t of e.tags) {
    await page.getByLabel("Tags").fill(t);
    await page.getByLabel("Tags").press("Enter");
  }
  if (e.bookmark) await page.getByRole("button", { name: "Bookmark", exact: true }).click();
  await page.getByText("Saved").waitFor({ timeout: 10_000 });
  if (page.viewportSize()!.width < 768) await page.getByRole("button", { name: "Entries" }).click();
}

async function walk(url: string, name: string, viewport: { width: number; height: number }, colorScheme: "light" | "dark", shots: string | undefined) {
  console.log(`Interface: ${name} (${viewport.width}px, ${colorScheme})`);
  const browser = await launch();
  try {
    const page = await browser.newPage({ viewport, colorScheme });
    page.setDefaultTimeout(15_000);
    const errors = watchErrors(page);
    const shot = async (n: string) => {
      if (!shots) return;
      await page.waitForTimeout(250);
      await page.screenshot({ path: resolve(shots, `${name}-${n}.png`) });
    };
    await createJournal(page, url);

    await write(page, { title: "Leaving the phone at home", text: "Noticed I was calmer on the walk.", day: daysAgo(2), mood: "Pleasant", tags: ["walks"] });
    await write(page, { title: "A hard meeting", text: "I got defensive.", day: daysAgo(1), mood: "Unpleasant", tags: ["work"], bold: "Ask first next time." });
    await write(page, { title: "Slow Sunday", text: "The calm lasted all day.", day: daysAgo(0), mood: "Very pleasant", tags: ["walks"], bookmark: true });

    await page.getByRole("button", { name: /Slow Sunday/ }).click();
    await page.getByLabel("Entry", { exact: true }).click();
    const picker = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Add photos or videos" }).filter({ visible: true }).click();
    await (await picker).setFiles(await samplePhoto(page));
    await page.locator(".photo img").click();
    // Typed key by key with the photo selected: it must become the caption, not replace the photo.
    await page.keyboard.type("Harbour at dusk", { delay: 20 });
    check((await page.getByLabel("Photo caption").inputValue()) === "Harbour at dusk" && (await page.locator(".photo img").count()) === 1, "typing on a photo writes its caption");
    await page.waitForTimeout(1500); // autosave
    await page.getByText("Saved").waitFor();
    const box = (await page.locator(".photo-frame").boundingBox())!;
    check(box.x >= 0 && box.x + box.width <= viewport.width && Math.abs(box.width / box.height - 1.5) < 0.02, "a photo fits the page and keeps its shape");
    await shot("photo");
    // A tall one, with its caption box on the same screen.
    await page.getByLabel("Choose photos or videos").setInputFiles(await samplePhoto(page, 1500, 2000));
    await page.waitForFunction(() => document.querySelectorAll(".photo img").length === 2);
    const tall = (await page.locator(".photo").last().boundingBox())!;
    check(tall.height < viewport.height * 0.75, "a tall photo and its caption fit on one screen");
    await page.getByLabel("Photo caption").last().click();
    await page.keyboard.type("Pier", { delay: 20 });
    check((await page.getByLabel("Photo caption").last().inputValue()) === "Pier" && (await page.getByLabel("Photo caption").first().inputValue()) === "Harbour at dusk", "each photo keeps its own caption");
    await shot("photo-tall");
    // A video on its own entry, so the list has to show its still.
    if (viewport.width < 768) await page.getByRole("button", { name: "Entries" }).click();
    await page.getByRole("button", { name: /A hard meeting/ }).click();
    await page.getByLabel("Choose photos or videos").setInputFiles(await sampleVideo(page));
    await page.locator(".video img").waitFor();
    const still = (await page.locator(".video .photo-frame").boundingBox())!;
    check(still.x >= 0 && still.x + still.width <= viewport.width && Math.abs(still.width / still.height - 16 / 9) < 0.03, "a video shows a still that fits the page");
    await page.locator(".video img").click({ position: { x: 12, y: 12 } });
    await page.keyboard.type("Waves", { delay: 20 });
    check((await page.getByLabel("Video caption").inputValue()) === "Waves" && (await page.locator(".video").count()) === 1, "typing on a video writes its caption");
    await shot("video");
    await page.getByRole("button", { name: "Play video: Waves" }).click();
    await page.waitForFunction(() => (document.querySelector<HTMLVideoElement>(".video video")?.currentTime ?? 0) > 0.2);
    await page.locator(".video video").focus();
    await page.keyboard.press("Space");
    check((await page.locator(".video video").count()) === 1 && (await page.getByLabel("Video caption").inputValue()) === "Waves", "the player's keys don't reach the text");
    await shot("video-playing");
    await page.waitForTimeout(1500); // autosave
    await page.getByText("Saved").waitFor();
    if (viewport.width < 768) await page.getByRole("button", { name: "Entries" }).click();
    await page.getByRole("button", { name: /A hard meeting/ }).locator("img").waitFor();
    check(true, "the list shows a preview of the video");
    await page.getByRole("button", { name: /Slow Sunday/ }).locator("img").waitFor();
    check(true, "the list shows a preview of the photo");
    await shot("timeline");

    await page.getByRole("button", { name: /A hard meeting/ }).click();
    check((await page.getByLabel("Entry", { exact: true }).innerHTML()).includes("<strong>Ask first"), "formatting is kept after saving");
    if (viewport.width < 768) await page.getByRole("button", { name: "Entries" }).click();

    await page.getByRole("radio", { name: "Bookmarked" }).click();
    check((await page.getByRole("button", { name: /Slow Sunday|A hard meeting|Leaving/ }).count()) === 1, "the bookmark filter shows one entry");
    await page.getByRole("radio", { name: "All", exact: true }).click();

    // Categories: name one, cancel one, file another entry by picking it, then show only those.
    const narrow = viewport.width < 768;
    const back = async () => narrow && (await page.getByRole("button", { name: "Entries" }).click());
    await page.getByRole("button", { name: /A hard meeting/ }).click();
    const field = page.getByLabel("Category", { exact: true });
    await field.selectOption("New category…");
    await page.keyboard.type("Oops");
    await page.keyboard.press("Escape");
    check((await field.locator("option:checked").textContent()) === "No category", "a category name can be cancelled");
    await field.selectOption("New category…");
    await page.keyboard.type("Self-care");
    await page.keyboard.press("Enter");
    check((await field.locator("option:checked").textContent()) === "Self-care", "a new category is chosen for the entry");
    await shot("category-field");
    await page.waitForTimeout(1500); // autosave
    await page.getByText("Saved").waitFor();
    await back();
    await page.getByRole("button", { name: /Leaving the phone/ }).click();
    await field.selectOption("Self-care");
    await page.waitForTimeout(1500);
    await page.getByText("Saved").waitFor();
    await back();
    const showOnly = async (name: string) =>
      viewport.width >= 1024
        ? page.getByRole("region", { name: "Categories" }).getByRole("button", { name }).click()
        : page.getByLabel("Show category").selectOption({ label: (await page.getByLabel("Show category").locator("option").allTextContents()).find((t) => t.startsWith(name))! });
    await showOnly("Self-care");
    check((await page.getByRole("button", { name: /Slow Sunday|A hard meeting|Leaving/ }).count()) === 2, "choosing a category shows only its entries");
    await shot("category");
    await page.getByRole("button", { name: "New entry" }).filter({ visible: true }).first().click();
    check((await field.locator("option:checked").textContent()) === "Self-care", "a new entry starts in the category being shown");
    await back();
    await showOnly("All entries");
    check((await page.getByRole("button", { name: /Slow Sunday|A hard meeting|Leaving/ }).count()) === 3, "all entries come back");

    await page.getByRole("button", { name: "Calendar" }).first().click();
    // Early in a month some of these days belong to the previous one.
    const thisMonth = [0, 1, 2].filter((n) => daysAgo(n).slice(0, 7) === daysAgo(0).slice(0, 7)).length;
    check((await page.getByRole("button", { name: /, 1 entry$/ }).count()) >= thisMonth, "the calendar marks the days with entries");
    await shot("calendar");

    await page.getByRole("button", { name: "Search" }).first().click();
    await page.getByRole("searchbox").fill("CALM");
    await page.getByText("2 entries").waitFor();
    await page.getByRole("searchbox").fill("#work");
    await page.getByText("1 entry").first().waitFor();
    check(true, "search ignores case and filters by #tag");
    await shot("search");

    await page.getByRole("button", { name: "Insights" }).first().click();
    const streak = await page.locator("section[aria-label='Current streak'] p").first().textContent();
    check(streak === "3", "insights count a three-day streak");
    await shot("insights");

    await page.getByRole("button", { name: "Lock" }).first().click();
    await page.getByLabel("Password").fill(PASSWORD);
    await page.getByRole("button", { name: "Unlock" }).click();
    await page.getByText("Slow Sunday").first().waitFor({ timeout: 30_000 });
    check(true, "locks and unlocks again");
    check(errors.length === 0, `no console errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  } finally {
    await browser.close();
  }
}

const SCREENS = [
  ["phone", { width: 390, height: 844 }, "light"],
  ["tablet", { width: 820, height: 1180 }, "light"],
  ["desktop", { width: 1280, height: 820 }, "light"],
  ["dark", { width: 1280, height: 820 }, "dark"],
] as const;
export const UI_PARTS: string[] = SCREENS.map(([name]) => name);

export async function uiSmoke(parts: string[]): Promise<void> {
  const shots = process.env.SMOKE_SHOTS;
  if (shots) await mkdir(shots, { recursive: true });
  const root = resolve(import.meta.dirname, "../../apps/desktop");
  const vite = await createServer({ root, configFile: resolve(root, "vite.config.ts"), logLevel: "error", server: { port: 0, strictPort: false } });
  await vite.listen();
  const url = vite.resolvedUrls!.local[0]!;
  try {
    for (const [name, viewport, scheme] of SCREENS) if (parts.includes(name)) await walk(url, name, viewport, scheme, shots);
  } finally {
    await vite.close();
  }
}
