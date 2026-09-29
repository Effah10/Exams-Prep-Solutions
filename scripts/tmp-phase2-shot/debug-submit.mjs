import { chromium } from "playwright-core";

const base = process.env.SHOT_BASE || "http://localhost:3000";
const browser = await chromium.launch({ channel: "chrome", headless: true });
const page = await browser.newPage();
page.on("console", (m) => m.type() === "error" && console.log("console:", m.text().slice(0, 300)));
page.on("pageerror", (e) => console.log("pageerror:", e.message.slice(0, 300)));
page.on("response", (r) => r.request().method() === "POST" && console.log("POST", r.status(), r.url()));
await page.goto(`${base}/dev/admin-content/subjects/new?as=super`, { waitUntil: "networkidle" });
await page.click("button[type=submit]");
await page.waitForTimeout(4000);
console.log("alerts:", await page.locator("[role=alert]").allInnerTexts());
console.log("button:", await page.locator("button[type=submit]").innerText());
await browser.close();
