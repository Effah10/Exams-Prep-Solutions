// Close-up captures of the question bank filter dropdowns (fixture only).
import { chromium } from "playwright-core";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "out-questions");
const base = process.env.SHOT_BASE || "http://localhost:3000";
const Q = "/dev/admin-content/questions";
const browser = await chromium.launch({ channel: "chrome", headless: true });

async function capture(page, name) {
  await page.waitForTimeout(900);
  const form = await page.locator("main form[role=search]").boundingBox();
  const list = await page.locator("[role=listbox]").boundingBox();
  const x = Math.max(0, Math.min(form.x, list.x) - 12);
  const y = Math.max(0, form.y - 12);
  const right = Math.max(form.x + form.width, list.x + list.width) + 12;
  const bottom = Math.max(form.y + form.height, list.y + list.height) + 12;
  await page.screenshot({ path: join(out, name), clip: { x, y, width: right - x, height: bottom - y } });
}

const desk = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const p = await desk.newPage();
await p.goto(`${base}${Q}?as=super&subject=22222222-2222-4222-8222-222222222222`, { waitUntil: "networkidle" });
await p.click("#bank-topic");
await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown");
await capture(p, "dropdown-topic.png");
await p.keyboard.press("Escape");
await p.click("#bank-status");
await capture(p, "dropdown-status.png");
await p.goto(`${base}${Q}?as=super&theme=dark`, { waitUntil: "networkidle" });
await p.click("#bank-subject");
await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowDown");
await capture(p, "dropdown-subject-dark.png");
await desk.close();

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const m = await phone.newPage();
await m.goto(`${base}${Q}?as=super`, { waitUntil: "networkidle" });
await m.click("#bank-subject");
await m.waitForTimeout(900);
await m.screenshot({ path: join(out, "dropdown-phone.png") });
await phone.close();
await browser.close();

