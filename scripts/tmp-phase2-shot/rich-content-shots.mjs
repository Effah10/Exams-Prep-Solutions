// Screenshots + DOM checks for the labelled renderer fixture page (/dev/rich-content). LOCAL FIXTURES, not client samples.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-render");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};

const browser = await chromium.launch({ channel: "chrome", headless: true });
for (const [label, width, query] of [["light", 1280, ""], ["dark", 1280, "?theme=dark"], ["390", 390, ""]]) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: width < 500 ? 2 : 1 });
  const p = await ctx.newPage();
  await p.goto(`${base}/dev/rich-content${query}`, { waitUntil: "networkidle", timeout: 120000 });
  const info = await p.evaluate(() => ({
    samples: document.querySelectorAll("[data-sample]").length,
    raw: [...document.querySelectorAll("[data-unsupported-math]")].map((el) => el.closest("[data-sample]")?.getAttribute("data-sample")),
    overflow: document.documentElement.scrollWidth > innerWidth + 1,
    fracs: document.querySelectorAll("[data-sample] [class*=frac]").length,
    breaks: document.querySelectorAll("[data-sample='workings-display'] br").length,
  }));
  if (label === "light") {
    check("all 27 labelled fixtures render", info.samples === 27, String(info.samples));
    check("unsupported samples fall back to raw source", ["unsupported-aligned", "unsupported-overline", "unsupported-unbalanced"].every((id) => info.raw.includes(id)), JSON.stringify(info.raw));
    check("only unsupported samples use raw fallback", info.raw.every((id) => id?.startsWith("unsupported-")), JSON.stringify(info.raw));
    check("fractions render as stacked fractions", info.fracs >= 5, String(info.fracs));
  }
  check(`${label}: no horizontal page overflow`, !info.overflow);
  await p.screenshot({ path: join(outDir, `rich-content-${label}.png`), fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} passed`);
process.exit(results.every(Boolean) ? 0 : 1);
