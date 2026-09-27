import { chromium } from "playwright-core";
const b = await chromium.launch({ channel: "chrome", headless: true });
const p = await (await b.newContext({ viewport: { width: 360, height: 844 } })).newPage();
await p.goto("http://127.0.0.1:3001/dev/admin-dashboard?as=super", { waitUntil: "networkidle" });
console.log(await p.evaluate(() => {
  const a = document.querySelector("a[class*='rowLink']");
  const chain = [];
  for (let el = a; el && el !== document.body; el = el.parentElement) {
    const r = el.getBoundingClientRect(); const cs = getComputedStyle(el);
    chain.push(`${el.tagName}.${String(el.className).split("__").pop().slice(0,20)} x=${Math.round(r.left)} w=${Math.round(r.width)} disp=${cs.display} minw=${cs.minWidth} gtc=${cs.gridTemplateColumns}`);
  }
  const kids = [...a.children].map((c) => `${c.className.split("__").pop()} w=${Math.round(c.getBoundingClientRect().width)} ws=${getComputedStyle(c).whiteSpace}`);
  return { chain, kids };
}));
await b.close();
