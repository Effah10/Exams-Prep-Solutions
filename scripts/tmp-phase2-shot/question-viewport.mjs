// Viewport (not full-page) captures of the question editor on a phone, to judge the sticky action bar.
import { chromium } from "playwright-core";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "out-questions");
const base = process.env.SHOT_BASE || "http://localhost:3000";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const c = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const p = await c.newPage();
for (const [name, path] of [
  ["phone-viewport-published", "/dev/admin-content/questions/f3000000-0000-4000-8000-000000000001?as=super"],
  ["phone-viewport-new", "/dev/admin-content/questions/new?as=super&type=theory"],
]) {
  await p.goto(`${base}${path}`, { waitUntil: "networkidle" });
  await p.evaluate(() => window.scrollTo(0, 600));
  await p.waitForTimeout(300);
  await p.screenshot({ path: join(out, `${name}.png`) });
}
await browser.close();
