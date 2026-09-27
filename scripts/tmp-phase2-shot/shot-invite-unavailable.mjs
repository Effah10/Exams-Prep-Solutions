import { chromium } from "playwright-core";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "screenshots");
const base = process.env.SHOT_BASE || "http://127.0.0.1:3001";

const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const [name, viewport] of [
  ["admin-team-invite-unavailable-desktop.png", { width: 1440, height: 900 }],
  ["admin-team-invite-unavailable-mobile-390.png", { width: 390, height: 844 }],
]) {
  const page = await browser.newPage({ viewport });
  await page.goto(`${base}/dev/admin-team?as=super&delivery=none`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(400);
  const state = await page.evaluate(() => {
    const button = [...document.querySelectorAll("button")].find((b) => b.getAttribute("aria-describedby") === "team-invite-unavailable");
    return {
      buttonDisabled: button?.disabled ?? null,
      note: document.getElementById("team-invite-unavailable")?.textContent ?? null,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    };
  });
  console.log(name, JSON.stringify(state));
  await page.screenshot({ path: join(outDir, name) });
  await page.close();
}
await browser.close();
