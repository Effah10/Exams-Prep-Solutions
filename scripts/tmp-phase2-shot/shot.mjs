import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "screenshots");
mkdirSync(outDir, { recursive: true });

const base = process.env.SHOT_BASE || "http://127.0.0.1:3001";

async function shot(page, name) {
  const path = join(outDir, name);
  await page.screenshot({ path, fullPage: false });
  console.log("wrote", name);
}

async function goto(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(400);
}

async function main() {
  const browser = await chromium.launch({
    channel: "chrome",
    headless: true,
  });

  // Mobile — suggestions (empty pins) + access none
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard?unread=0");
    await shot(page, "phase2-dashboard-mobile-390.png");
    await context.close();
  }

  // Mobile — pinned subjects + active access
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard?pins=1&access=active&unread=0");
    await shot(page, "phase2-dashboard-mobile-390-pins.png");
    await page.evaluate(() => window.scrollTo(0, 360));
    await page.waitForTimeout(200);
    await shot(page, "phase2-dashboard-mobile-390-pins-subjects.png");
    await context.close();
  }

  // Mobile subjects catalogue with pins
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-subjects?pins=1");
    await shot(page, "phase2-subjects-mobile-390.png");
    await context.close();
  }

  // Desktop — suggestions
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard?unread=0");
    await shot(page, "phase2-dashboard-desktop.png");
    await context.close();
  }

  // Desktop — pinned + resume + active access
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard?pins=1&access=active&resume=1&unread=0");
    await shot(page, "phase2-dashboard-desktop-pins.png");
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
