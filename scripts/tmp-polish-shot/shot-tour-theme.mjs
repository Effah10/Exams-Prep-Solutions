import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://127.0.0.1:3001";

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, name), fullPage: false });
  console.log("wrote", name);
}

async function goto(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(700);
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  const shots = [
    {
      name: "tour-welcome-mobile-light.png",
      path: "/dev/student-dashboard?tour=welcome",
      viewport: { width: 390, height: 844 },
    },
    {
      name: "tour-welcome-mobile-dark.png",
      path: "/dev/student-dashboard?tour=welcome&theme=dark",
      viewport: { width: 390, height: 844 },
    },
    {
      name: "tour-welcome-desktop-light.png",
      path: "/dev/student-dashboard?tour=welcome",
      viewport: { width: 1280, height: 900 },
    },
    {
      name: "tour-welcome-desktop-dark.png",
      path: "/dev/student-dashboard?tour=welcome&theme=dark",
      viewport: { width: 1280, height: 900 },
    },
    {
      name: "tour-step-mobile-light.png",
      path: "/dev/student-dashboard?tour=1",
      viewport: { width: 390, height: 844 },
    },
    {
      name: "tour-step-mobile-dark.png",
      path: "/dev/student-dashboard?tour=1&theme=dark",
      viewport: { width: 390, height: 844 },
    },
    {
      name: "tour-step-desktop-light.png",
      path: "/dev/student-dashboard?tour=1",
      viewport: { width: 1280, height: 900 },
    },
    {
      name: "tour-step-desktop-dark.png",
      path: "/dev/student-dashboard?tour=1&theme=dark",
      viewport: { width: 1280, height: 900 },
    },
  ];

  for (const item of shots) {
    const context = await browser.newContext({
      viewport: item.viewport,
      deviceScaleFactor: item.viewport.width < 700 ? 2 : 1,
    });
    const page = await context.newPage();
    await goto(page, item.path);
    await page.waitForSelector('[role="dialog"]', { timeout: 15000 });
    await page.waitForTimeout(400);
    await shot(page, item.name);
    await context.close();
  }

  // Mid-tour theme switch: keep step, flip shell theme attribute (fixture URL theme is sticky).
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard?tour=1&theme=dark");
    await page.waitForSelector('[role="dialog"]');
    await page.waitForTimeout(300);
    await page.getByRole("button", { name: /next/i }).click();
    await page.waitForTimeout(400);
    await shot(page, "tour-step-mobile-dark-mid.png");
    await page.evaluate(() => {
      document.querySelector("[data-student-shell='true']")?.setAttribute("data-theme", "light");
    });
    await page.waitForTimeout(400);
    await shot(page, "tour-theme-switch-while-open.png");
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
