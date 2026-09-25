import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "screenshots");
mkdirSync(outDir, { recursive: true });

const base = process.env.SHOT_BASE || "http://127.0.0.1:3001";

async function shot(page, name, opts = {}) {
  const path = join(outDir, name);
  await page.screenshot({ path, fullPage: false, ...opts });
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

  // 360 dashboard EN
  {
    const context = await browser.newContext({
      viewport: { width: 360, height: 800 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard");
    await shot(page, "polish-dashboard-mobile-360.png");
    // Scroll to subjects + summary
    await page.evaluate(() => window.scrollTo(0, 420));
    await page.waitForTimeout(200);
    await shot(page, "polish-dashboard-mobile-360-subjects.png");
    await context.close();
  }

  // 390 dashboard EN + enlarged text + FR/IT header check
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard");
    await shot(page, "polish-dashboard-mobile-390.png");
    await page.evaluate(() => window.scrollTo(0, 480));
    await page.waitForTimeout(200);
    await shot(page, "polish-dashboard-mobile-390-subjects.png");

    // Enlarged text
    await page.addStyleTag({ content: "html { font-size: 20px !important; }" });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(200);
    await shot(page, "polish-dashboard-mobile-390-enlarged.png");
    await context.close();
  }

  // Subjects 390 — same simplified shell
  {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-subjects");
    await shot(page, "polish-subjects-mobile-390.png");
    await context.close();
  }

  // FR / IT compact labels
  for (const [locale, file] of [
    ["fr", "polish-dashboard-mobile-390-fr.png"],
    ["it", "polish-dashboard-mobile-390-it.png"],
  ]) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      locale,
    });
    const page = await context.newPage();
    await page.context().addCookies([
      {
        name: "NEXT_LOCALE",
        value: locale,
        domain: "127.0.0.1",
        path: "/",
      },
    ]);
    await goto(page, "/dev/student-dashboard");
    await page.evaluate(() => window.scrollTo(0, 280));
    await page.waitForTimeout(250);
    await shot(page, file);
    await context.close();
  }

  // Desktop
  {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await goto(page, "/dev/student-dashboard");
    await shot(page, "polish-dashboard-desktop.png");
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
