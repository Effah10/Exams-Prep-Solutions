import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3002";

async function goto(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 90000 });
  await page.waitForTimeout(300);
}

async function shot(page, name, fullPage = true) {
  await page.screenshot({ path: join(outDir, name), fullPage });
  console.log("wrote", name);
}

const inspect = (page) =>
  page.evaluate(() => {
    const header = document.querySelector("header");
    const h1 = document.querySelector("main h1");
    const grid = document.querySelector("section[aria-label] ");
    const metricGrid = document.querySelector("[data-count]");
    const cols = metricGrid ? getComputedStyle(metricGrid).gridTemplateColumns.split(" ").length : 0;
    return {
      width: innerWidth,
      overflowX: document.documentElement.scrollWidth > innerWidth,
      h1BelowHeader: h1 && header ? h1.getBoundingClientRect().top >= header.getBoundingClientRect().bottom : null,
      metricColumns: cols,
      metricCards: metricGrid ? metricGrid.children.length : 0,
      headings: [...document.querySelectorAll("main h2")].map((h) => h.textContent.trim()),
      primary: document.querySelector("main header a")?.textContent.trim() ?? null,
      quick: [...document.querySelectorAll("#dash-quick + ul a")].map((a) => a.querySelector("span span")?.textContent.trim()),
      activity: [...document.querySelectorAll("#dash-activity")].length
        ? [...document.querySelector("#dash-activity").closest("section").querySelectorAll("tbody tr")].map((tr) => tr.innerText.replace(/\s+/g, " ").trim())
        : [],
      boardHeights: (() => {
        const a = document.querySelector("#dash-content")?.closest("section");
        const b = document.querySelector("#dash-quick")?.closest("section");
        return a && b ? [Math.round(a.getBoundingClientRect().height), Math.round(b.getBoundingClientRect().height), Math.round(a.getBoundingClientRect().top), Math.round(b.getBoundingClientRect().top)] : null;
      })(),
      hasContentTable: Boolean(document.querySelector("main table")),
      unavailableMetrics: document.querySelectorAll("[data-count] .sr-only").length,
      smallTargets: [...document.querySelectorAll("main a, main button")]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height < 24).length,
      grid: Boolean(grid),
    };
  });

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const report = {};

  const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const d = await desktop.newPage();
  for (const [name, path] of [
    ["desktop-fresh", "/dev/admin-dashboard?state=fresh"],
    ["desktop-populated", "/dev/admin-dashboard"],
    ["desktop-client", "/dev/admin-dashboard?as=client"],
    ["desktop-support", "/dev/admin-dashboard?as=support"],
    ["desktop-dark", "/dev/admin-dashboard?theme=dark"],
    ["desktop-empty", "/dev/admin-dashboard?state=empty"],
    ["desktop-partial", "/dev/admin-dashboard?state=partial"],
    ["desktop-error", "/dev/admin-dashboard?state=error"],
  ]) {
    await goto(d, path);
    report[name] = await inspect(d);
    await shot(d, `${name}.png`);
  }

  // Keyboard order: primary action first, then main column, then the secondary column.
  await goto(d, "/dev/admin-dashboard");
  await d.focus("main");
  const order = [];
  for (let i = 0; i < 12; i++) {
    await d.keyboard.press("Tab");
    order.push(await d.evaluate(() => document.activeElement?.textContent?.trim().slice(0, 40)));
  }
  report.tabOrder = order;
  const focusRing = await d.evaluate(() => {
    const el = document.activeElement;
    const s = getComputedStyle(el);
    return `${s.outlineStyle} ${s.outlineWidth}`;
  });
  report.focusRing = focusRing;

  for (const locale of ["fr", "it"]) {
    await desktop.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    await goto(d, "/dev/admin-dashboard");
    report[`desktop-${locale}`] = await inspect(d);
    await shot(d, `desktop-${locale}.png`);
  }
  await desktop.clearCookies();
  await desktop.close();

  const tablet = await browser.newContext({ viewport: { width: 820, height: 1180 }, deviceScaleFactor: 1 });
  const t = await tablet.newPage();
  await goto(t, "/dev/admin-dashboard");
  report.tablet = await inspect(t);
  await shot(t, "tablet-820.png");
  await tablet.close();

  for (const width of [390, 360]) {
    const phone = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const p = await phone.newPage();
    await goto(p, "/dev/admin-dashboard?state=fresh");
    report[`phone-${width}-fresh`] = await inspect(p);
    await shot(p, `phone-${width}-fresh.png`);
    await goto(p, "/dev/admin-dashboard");
    report[`phone-${width}`] = await inspect(p);
    await shot(p, `phone-${width}.png`);
    await goto(p, "/dev/admin-dashboard?as=support&theme=dark");
    report[`phone-${width}-support-dark`] = await inspect(p);
    await shot(p, `phone-${width}-support-dark.png`);
    await phone.addCookies([{ name: "NEXT_LOCALE", value: "fr", url: base }]);
    await goto(p, "/dev/admin-dashboard");
    report[`phone-${width}-fr`] = await inspect(p);
    await shot(p, `phone-${width}-fr.png`);
    await phone.close();
  }

  await browser.close();
  console.log(JSON.stringify(report, null, 1));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
