/**
 * Browser checks for the exam watermark and theory marking fixtures (no database, no live Supabase).
 *   npx next dev -p 3046   (repo root)
 *   node scripts/local-046-theory-marking-browser/run.mjs
 * Use localhost, not 127.0.0.1: Next dev withholds client scripts from origins outside allowedDevOrigins.
 * Screenshots go to the OS temp folder (eps-046-shots).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const playwrightPath = path.join(__dirname, "..", "local-023-browser", "node_modules", "playwright-core");
const { chromium } = require(playwrightPath);
const base = process.env.EPS_DEV_URL ?? "http://localhost:3046";
const shots = path.join(os.tmpdir(), "eps-046-shots");
fs.mkdirSync(shots, { recursive: true });

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};

const VIEWPORTS = [
  { label: "1280", width: 1280, height: 900, isMobile: false },
  { label: "390", width: 390, height: 844, isMobile: true },
];

async function open(context, url) {
  const page = await context.newPage();
  await page.goto(`${base}${url}`, { waitUntil: "networkidle", timeout: 60000 });
  return page;
}

async function watermarkFacts(page) {
  return page.evaluate(() => {
    const visible = (node) => node.getClientRects().length > 0;
    const layers = [...document.querySelectorAll('[data-testid="exam-watermark"]')].filter(visible);
    const layer = layers[0];
    if (!layer) return null;
    const style = getComputedStyle(layer);
    const rail = document.querySelector("aside");
    const railBox = rail?.getBoundingClientRect();
    const overlaps = (box) => Boolean(railBox && railBox.width > 0 && box.left < railBox.right && box.right > railBox.left && box.top < railBox.bottom && box.bottom > railBox.top);
    const questionCards = [...document.querySelectorAll("main > section")].filter((card) => visible(card) && card.querySelector('[role="radiogroup"], textarea'));
    return {
      inQuestionPanel: layers.every((item) => item.parentElement.tagName === "SECTION" && item.parentElement.parentElement?.tagName === "MAIN"),
      count: layers.length,
      questionCards: questionCards.length,
      overlapsRail: layers.some((item) => overlaps(item.getBoundingClientRect())),
      name: layer.getAttribute("data-watermark-name"),
      ariaHidden: layer.getAttribute("aria-hidden"),
      pointerEvents: style.pointerEvents,
      userSelect: style.userSelect || style.webkitUserSelect,
      opacity: Number(style.opacity),
      mask: (style.maskImage || style.webkitMaskImage || "").startsWith("url("),
      text: layer.textContent,
      coversHost: layers.every((item) => {
        const box = item.getBoundingClientRect();
        const card = item.parentElement;
        const cardBox = card.getBoundingClientRect();
        return Math.abs(box.height - card.clientHeight) < 2 && Math.abs(box.width - card.clientWidth) < 2 && box.top >= cardBox.top && box.bottom <= cardBox.bottom;
      }),
      overflowX: document.documentElement.scrollWidth > window.innerWidth + 1,
    };
  });
}

async function hitIs(page, selector) {
  const locator = page.locator(selector).first();
  if ((await locator.count()) === 0) return "missing";
  return locator.evaluate((target) => {
    target.scrollIntoView({ block: "center" });
    const box = target.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return hit && (hit === target || target.contains(hit)) ? "target" : hit?.getAttribute("data-testid") ?? hit?.tagName ?? "none";
  });
}

async function watermarkChecks(browser) {
  const screens = [
    { label: "objective Past Paper", url: "/dev/student-exam-watermark", control: '[role="radio"]', kind: "radio" },
    { label: "Mock", url: "/dev/student-exam-watermark?view=mock", control: '[role="radio"]', kind: "radio" },
    { label: "theory Past Paper", url: "/dev/student-theory", control: "textarea", kind: "textarea" },
  ];
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, deviceScaleFactor: 1 });
    for (const screen of screens) {
      const page = await open(context, screen.url);
      await page.waitForSelector(screen.control, { timeout: 30000 });
      const facts = await watermarkFacts(page);
      const where = `${screen.label} @${viewport.label}`;
      check(`${where}: watermark shows the student name`, facts?.name === "Ama Mensah", JSON.stringify(facts));
      check(
        `${where}: watermark is hidden from assistive tech, not selectable and ignores the pointer`,
        facts && facts.ariaHidden === "true" && facts.pointerEvents === "none" && facts.userSelect === "none" && facts.text === "" && facts.mask,
        JSON.stringify(facts),
      );
      check(`${where}: one watermark per visible question card, inside the card only, clear of the navigator`, facts && facts.count >= 1 && facts.count === facts.questionCards && facts.inQuestionPanel && facts.coversHost && !facts.overlapsRail, JSON.stringify(facts));
      check(`${where}: watermark is subtle (opacity 0.08–0.12) with no horizontal overflow`, facts && facts.opacity >= 0.08 && facts.opacity <= 0.12 && !facts.overflowX, JSON.stringify(facts));
      check(`${where}: answer control receives the pointer`, (await hitIs(page, screen.control)) === "target");
      const flag = page.locator('button:has-text("Flag")').first();
      if (await flag.count()) check(`${where}: flag button receives the pointer`, (await hitIs(page, 'button:has-text("Flag")')) === "target");
      const nextButton = await page.$('button:has-text("Next")');
      if (nextButton) check(`${where}: navigation receives the pointer`, (await hitIs(page, 'button:has-text("Next")')) === "target");
      if (screen.kind === "radio") {
        const option = page.locator(screen.control).first();
        await option.scrollIntoViewIfNeeded();
        const box = await option.boundingBox();
        await page.evaluate(() => {
          window.addEventListener("click", (event) => {
            window.__optionHit = Boolean(event.target.closest?.('[role="radio"]'));
            event.stopPropagation();
            event.preventDefault();
          }, { capture: true, once: true });
        });
        await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
        check(`${where}: a real pointer click on an option lands on the option`, await page.evaluate(() => window.__optionHit === true));
      } else {
        const box = page.locator("textarea").first();
        await box.click();
        await box.fill("Typed through the watermark");
        check(`${where}: typing into the answer box works`, (await box.inputValue()) === "Typed through the watermark");
      }
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({ path: path.join(shots, `watermark-${screen.label.replace(/\s+/g, "-").toLowerCase()}-${viewport.label}.png`) });
      const submit = page.locator('button:has-text("Submit")').first();
      if (await submit.count()) {
        await submit.click();
        await page.getByRole("dialog").waitFor({ timeout: 10000 });
        check(`${where}: the submit dialog stays above the watermark and the shell`, (await hitIs(page, '[role="dialog"]')) === "target");
        await page.keyboard.press("Escape");
      }
      await page.close();
    }
    const learn = await open(context, "/dev/student-practice");
    check(`Learn practice @${viewport.label}: no watermark`, (await learn.$('[data-testid="exam-watermark"]')) === null);
    await learn.close();
    await context.close();
  }
}

async function markingChecks(browser) {
  for (const viewport of VIEWPORTS) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height }, isMobile: viewport.isMobile, deviceScaleFactor: 1 });
    const v = viewport.label;

    const queue = await open(context, "/dev/admin-theory-marking");
    const body = await queue.textContent("main");
    check(`queue @${v}: shows the three status totals`, ["Awaiting assessment", "In progress", "Marked"].every((label) => body.includes(label)));
    check(`queue @${v}: lists submissions with student, paper and answer split`, body.includes("Ama Mensah") && body.includes("BECE Integrated Science Paper 2") && body.includes("answered"));
    await queue.screenshot({ path: path.join(shots, `queue-${v}.png`), fullPage: true });
    await queue.goto(`${base}/dev/admin-theory-marking?status=marked`, { waitUntil: "networkidle" });
    const markedOnly = await queue.textContent("main");
    check(`queue @${v}: status filter narrows the list`, markedOnly.includes("Yaw Darko") && !markedOnly.includes("Kwame Boateng"));
    await queue.close();

    const mark = await open(context, "/dev/admin-theory-marking?view=mark");
    const whole = mark.locator('input[id$="-whole"]').first();
    const finalise = mark.getByRole("button", { name: "Finalise marks" });
    await whole.fill("11");
    check(`marking @${v}: a mark above the maximum is rejected inline`, (await mark.textContent("main")).includes("Marks cannot be more than 10."));
    await whole.fill("-1");
    check(`marking @${v}: a negative mark is rejected inline`, (await mark.textContent("main")).includes("Marks cannot be negative."));
    check(`marking @${v}: finalise stays disabled while marks are invalid`, await finalise.isDisabled());
    await whole.fill("8");
    await whole.blur();
    const partB = mark.locator('input[id$="-b"]').first();
    await partB.fill("3");
    await partB.blur();
    await mark.waitForFunction(() => document.body.textContent.includes("2 of 2 questions reviewed"), null, { timeout: 10000 });
    await mark.waitForFunction(() => /All changes saved|Saved at/.test(document.body.textContent), null, { timeout: 10000 });
    check(`marking @${v}: running total adds whole and part marks`, (await mark.textContent("aside")).includes("15 of 20"));
    check(`marking @${v}: finalise is enabled once every question is reviewed and saved`, await finalise.isEnabled());
    await mark.screenshot({ path: path.join(shots, `marking-${v}.png`), fullPage: true });
    await finalise.click();
    const dialog = mark.getByRole("dialog");
    await dialog.waitFor({ timeout: 10000 });
    check(`marking @${v}: confirmation states the awarded total`, (await dialog.textContent()).includes("Awarded 15 out of 20 marks"));
    await mark.screenshot({ path: path.join(shots, `marking-confirm-${v}.png`) });
    await dialog.getByRole("button", { name: "Finalise", exact: true }).click();
    await mark.waitForFunction(() => document.body.textContent.includes("Awarded 15 out of 20 marks (75%)"), null, { timeout: 10000 });
    check(`marking @${v}: after finalising the marks are read-only`, await whole.isDisabled());
    check(`marking @${v}: finalise control is gone after finalising`, (await mark.getByRole("button", { name: "Finalise marks" }).count()) === 0);
    await mark.close();

    const conflict = await open(context, "/dev/admin-theory-marking?view=mark&conflict=1");
    const first = conflict.locator('input[id$="-whole"]').first();
    await first.fill("5");
    await first.blur();
    await conflict.waitForFunction(() => /All changes saved|Saved at/.test(document.body.textContent), null, { timeout: 10000 });
    await first.fill("6");
    await first.blur();
    await conflict.waitForSelector('[role="alert"]:has-text("Someone else changed these marks")', { timeout: 10000 });
    check(`marking @${v}: a revision conflict shows a refresh message and locks editing`, (await conflict.getByRole("button", { name: "Refresh" }).count()) === 1 && (await first.isDisabled()));
    await conflict.screenshot({ path: path.join(shots, `marking-conflict-${v}.png`) });
    await conflict.close();

    const blocked = await open(context, "/dev/admin-theory-marking?view=blocked");
    const blockedText = await blocked.textContent("main");
    check(`marking @${v}: a missing maximum shows "Marks not configured" and blocks finalising`, blockedText.includes("Marks not configured") && (await blocked.getByRole("button", { name: "Finalise marks" }).isDisabled()));
    await blocked.close();

    const marked = await open(context, "/dev/admin-theory-marking?view=marked");
    check(`marking @${v}: a finalised paper opens read-only with its result`, (await marked.textContent("main")).includes("Awarded 15 out of 20 marks (75%)") && (await marked.locator("textarea").first().isDisabled()));
    await marked.close();

    const awaiting = await open(context, "/dev/student-theory/results");
    const awaitingText = await awaiting.textContent("main");
    check(`student results @${v}: before finalising shows awaiting assessment and no percentage`, awaitingText.includes("Awaiting assessment") && !awaitingText.includes("%") && (await awaiting.$('[data-testid="theory-assessed"]')) === null);
    await awaiting.close();

    const assessed = await open(context, "/dev/student-theory/results?state=marked");
    const assessedText = await assessed.textContent("main");
    check(
      `student results @${v}: after finalising shows marks, maximum, percentage, per-question marks and comment`,
      assessedText.includes("Assessed") && assessedText.includes("14 out of 20 marks") && assessedText.includes("70%") && assessedText.includes("7 / 10 marks") && assessedText.includes("Marker's comment") && assessedText.includes("Marks: 1 / 2"),
    );
    check(`student results @${v}: no marking guide or awaiting banner after finalising`, !/marking guide/i.test(assessedText) && (await assessed.$('[data-testid="theory-awaiting"]')) === null);
    await assessed.screenshot({ path: path.join(shots, `student-assessed-${v}.png`), fullPage: true });
    await assessed.close();

    const progress = await open(context, "/dev/student-progress");
    const progressText = await progress.textContent("main");
    check(`progress @${v}: finalised theory appears as marks, separate from objective accuracy`, progressText.includes("Theory: 42 of 60 marks · 70%") && progressText.includes("1 of 4 · 25%"));
    check(`progress @${v}: unmarked theory is listed as awaiting, not scored`, progressText.includes("awaiting assessment and not counted yet") && progressText.includes("Awaiting assessment"));
    await progress.screenshot({ path: path.join(shots, `progress-${v}.png`), fullPage: true });
    await progress.close();

    await context.close();
  }
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  try {
    await watermarkChecks(browser);
    await markingChecks(browser);
  } finally {
    await browser.close();
  }
  const passed = results.filter(Boolean).length;
  console.log(`${passed}/${results.length} browser checks passed`);
  console.log(`screenshots: ${shots}`);
  process.exit(passed === results.length ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
