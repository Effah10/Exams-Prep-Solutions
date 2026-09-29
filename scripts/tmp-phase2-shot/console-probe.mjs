// Logs browser console errors while walking the fixture practice flow.
import { chromium } from "playwright-core";

const base = process.env.SHOT_BASE || "http://localhost:3000";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const p = await browser.newPage();
const errors = [];
p.on("console", (m) => {
  if (m.type() === "error" || m.type() === "warning") errors.push(`[${m.type()}] ${p.url().replace(base, "")} :: ${m.text().slice(0, 400)}`);
});
p.on("pageerror", (e) => errors.push(`[pageerror] ${e.message.slice(0, 400)}`));
await p.goto(`${base}/dev/student-practice`, { waitUntil: "networkidle" });
await p.getByRole("button", { name: "Start practice" }).click();
await p.waitForURL(/session/);
await p.locator("main [role=radio]").first().waitFor();
await p.reload({ waitUntil: "networkidle" });
await p.locator("main [role=radio]").first().click();
await p.getByRole("button", { name: "Check answer" }).click();
await p.locator("main [data-tone]").waitFor();
await p.getByRole("button", { name: "Finish practice" }).last().click();
await p.getByRole("button", { name: "Finish now" }).click();
await p.waitForURL(/results/);
await p.waitForLoadState("networkidle");
await p.reload({ waitUntil: "networkidle" });
await p.waitForTimeout(1000);
console.log(errors.join("\n") || "no console errors");
await browser.close();
