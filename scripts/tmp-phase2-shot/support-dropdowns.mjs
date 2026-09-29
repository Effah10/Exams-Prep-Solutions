// Browser checks for the support inbox filters on the /dev/admin-support fixture.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-support");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

async function go(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForTimeout(300);
}

const boxes = (page) =>
  page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right };
    };
    return {
      search: rect("#support-q"),
      status: rect("#support-status"),
      category: rect("#support-category"),
      priority: rect("#support-priority"),
      apply: rect("form[role=search] button[type=submit]"),
      form: rect("form[role=search]"),
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      truncated: ["#support-status", "#support-category", "#support-priority"]
        .map((sel) => document.querySelector(`${sel} span:not([aria-hidden])`))
        .filter((el) => el && el.scrollWidth > el.clientWidth + 1).length,
    };
  });

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const p = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();

  await go(p, "/dev/admin-support");
  let b = await boxes(p);
  check("desktop: all filters on one row", [b.status, b.category, b.priority, b.apply].every((r) => Math.abs(r.y - b.search.y) < 4 || Math.abs(r.y + r.h - (b.search.y + b.search.h)) < 4), JSON.stringify(b));
  check("desktop: search no longer dominates the row", b.search.w < b.form.w * 0.45, `${b.search.w} of ${b.form.w}`);
  check("desktop: each filter at least 150px wide", [b.status, b.category, b.priority].every((r) => r.w >= 150), JSON.stringify([b.status.w, b.category.w, b.priority.w]));
  check("desktop: filter labels not truncated", b.truncated === 0, String(b.truncated));
  check("desktop: filters span to the card edge", b.form.x + b.form.w - b.apply.right < 2);
  check("desktop: no horizontal overflow", !b.overflowX);
  check("status trigger is a custom listbox button", (await p.getAttribute("#support-status", "aria-haspopup")) === "listbox");
  await p.screenshot({ path: join(outDir, "support-desktop.png") });

  await p.click("#support-status");
  await p.waitForTimeout(400);
  const statusOptions = await p.locator("[role=listbox] [role=option]").count();
  check("status list shows All + 5 statuses", statusOptions === 6, String(statusOptions));
  check("status options carry tone dots", (await p.locator("[role=listbox] [data-tone]").count()) === 5);
  await p.screenshot({ path: join(outDir, "support-status-open.png") });
  await p.locator("[role=listbox] [role=option]", { hasText: "Waiting" }).first().click();
  check("choosing a status updates hidden input", (await p.inputValue("input[name=status]")) === "waiting_on_student" || (await p.inputValue("input[name=status]")).startsWith("waiting"));
  check("list closes after choosing", (await p.locator("[role=listbox]").count()) === 0);

  await p.focus("#support-priority");
  await p.keyboard.press("ArrowDown");
  await p.waitForTimeout(300);
  check("keyboard opens priority list", (await p.locator("[role=listbox]").count()) === 1);
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  check("keyboard picks last priority", (await p.inputValue("input[name=priority]")) === "high", await p.inputValue("input[name=priority]"));

  await p.click("#support-category");
  await p.waitForTimeout(400);
  await p.screenshot({ path: join(outDir, "support-category-open.png") });
  await p.keyboard.press("Escape");

  for (const width of [820, 390, 360]) {
    await p.setViewportSize({ width, height: 900 });
    await go(p, "/dev/admin-support");
    b = await boxes(p);
    check(`${width}: no horizontal overflow`, !b.overflowX);
    check(`${width}: filter labels not truncated`, b.truncated === 0, String(b.truncated));
    check(`${width}: search spans the full row`, Math.abs(b.search.w - b.form.w) < 60, `${b.search.w} of ${b.form.w}`);
    await p.screenshot({ path: join(outDir, `support-${width}.png`) });
  }

  await p.setViewportSize({ width: 1440, height: 900 });
  await go(p, "/dev/admin-support?theme=dark");
  await p.click("#support-priority");
  await p.waitForTimeout(400);
  check("dark: priority list opens", (await p.locator("[role=listbox]").count()) === 1);
  await p.screenshot({ path: join(outDir, "support-dark.png") });

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
