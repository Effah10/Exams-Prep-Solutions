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
  await page.waitForTimeout(450);
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-subjects");
    await shot(page, "phase2-fix-subjects-desktop.png");
    await goto(page, "/dev/student-subjects?pins=1");
    await shot(page, "phase2-fix-subjects-desktop-pins.png");
    await goto(page, "/dev/student-subjects?notice=unavailable");
    await shot(page, "phase2-fix-subjects-desktop-error.png");
    await context.close();
  }

  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-subjects?pins=1");
    await shot(page, "phase2-fix-subjects-mobile-390.png");
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
