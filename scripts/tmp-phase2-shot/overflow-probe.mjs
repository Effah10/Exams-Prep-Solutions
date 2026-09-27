import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await (await b.newContext({ viewport: { width: 360, height: 844 } })).newPage();
await p.goto("http://127.0.0.1:3001/dev/admin-dashboard?as=super", { waitUntil: "networkidle" });
console.log(await p.evaluate(() => {
  const w = window.innerWidth;
  return [...document.querySelectorAll("body *")].filter((el) => el.getBoundingClientRect().right > w + 0.5)
    .slice(0, 12).map((el) => `${el.tagName}.${String(el.className).slice(0, 60)} right=${Math.round(el.getBoundingClientRect().right)}`);
}));
await b.close();
