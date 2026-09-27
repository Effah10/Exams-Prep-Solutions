import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const outDir = join(root, "docs", "screenshots");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://127.0.0.1:3001";

async function shot(page, name, fullPage = false) {
  await page.screenshot({ path: join(outDir, name), fullPage });
  console.log("wrote", name);
}

async function goto(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 60000 });
  await page.waitForTimeout(400);
}

async function checks(page) {
  const results = {};
  for (const slug of ["weekly", "monthly", "yearly"]) {
    await goto(page, `/dev/student-plans?view=review&plan=${slug}`);
    results[slug] = await page.evaluate(() => {
      const pay = document.querySelector("button[aria-disabled='true']");
      return {
        title: document.querySelector("h1")?.textContent,
        total: document.querySelector("#checkout-summary + dl div:last-child dd")?.textContent,
        plan: document.querySelector("#checkout-plan")?.textContent,
        benefits: [...document.querySelectorAll("details li")].map((li) => li.textContent),
        pay: pay?.textContent,
        payDisabled: pay?.disabled,
        overflow: document.documentElement.scrollWidth > window.innerWidth,
      };
    });
  }
  await goto(page, "/dev/student-plans?view=review&plan=monthly");
  const radio = page.locator("input[type=radio]").first();
  await radio.focus();
  await page.keyboard.press("ArrowRight");
  results.keyboard = await page.evaluate(() => ({
    checked: document.querySelector("input[type=radio]:checked")?.value,
    panel: document.querySelector("[aria-live='polite'] p")?.textContent,
  }));
  await page.locator("summary").first().press("Enter");
  results.detailsOpen = await page.evaluate(() => document.querySelector("details")?.open);
  await goto(page, "/dev/student-plans?view=review&plan=monthly&price=1");
  results.urlPriceIgnored = await page.evaluate(
    () => document.querySelector("#checkout-summary + dl div:last-child dd")?.textContent,
  );
  await goto(page, "/dev/student-plans");
  results.plansCards = await page.evaluate(() =>
    [...document.querySelectorAll("article")].map((card) => ({
      name: card.querySelector("h3")?.textContent,
      badge: card.querySelector("[class*='recommendedBadge']")?.textContent ?? null,
      benefits: [...card.querySelectorAll("li")].map((li) => li.textContent),
      ctaBottom: Math.round(card.querySelector("a, span[class*='planCtaCurrent']").getBoundingClientRect().bottom),
    })),
  );
  await goto(page, "/pricing");
  results.publicCards = await page.evaluate(() =>
    [...document.querySelectorAll("article[data-featured]")].map((card) => ({
      name: card.querySelector("h3")?.textContent,
      badge: card.querySelector("[class*='recommended']")?.textContent ?? null,
      price: card.querySelector("[class*='price']")?.textContent,
      benefits: [...card.querySelectorAll("li")].map((li) => li.textContent),
    })),
  );
  console.log(JSON.stringify(results, null, 2));
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await goto(page, "/dev/student-plans");
    await shot(page, "phase3-plans-desktop.png");
    await goto(page, "/dev/student-plans?access=active");
    await shot(page, "phase3-plans-desktop-current.png");
    await goto(page, "/dev/student-plans?view=review&plan=monthly");
    await shot(page, "phase3-checkout-desktop.png");
    await goto(page, "/dev/student-plans?view=review&plan=yearly&theme=dark");
    await shot(page, "phase3-checkout-desktop-dark.png");
    await goto(page, "/dev/student-plans?view=review&plan=weekly&account=error");
    await shot(page, "phase3-checkout-account-error.png");
    await goto(page, "/dev/student-plans?view=review&plan=not-real");
    await shot(page, "phase3-review-invalid-desktop.png");
    await goto(page, "/pricing");
    await page.locator("#pricing-plans-heading").evaluate((el) => el.parentElement.scrollIntoView());
    await page.waitForTimeout(900);
    await shot(page, "phase3-public-pricing-desktop.png");
    await checks(page);
    await context.close();
  }

  {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await goto(page, "/dev/student-plans");
    await shot(page, "phase3-plans-tablet-768.png");
    await goto(page, "/dev/student-plans?view=review&plan=monthly");
    await shot(page, "phase3-checkout-tablet-768.png", true);
    await context.close();
  }

  for (const width of [390, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await goto(page, "/dev/student-plans");
    await shot(page, `phase3-plans-mobile-${width}.png`, true);
    await goto(page, "/dev/student-plans?view=review&plan=monthly");
    await shot(page, `phase3-checkout-mobile-${width}.png`, true);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
    await page.waitForTimeout(300);
    const payVisible = await page.evaluate(() => {
      const pay = document.querySelector("button[aria-disabled='true']").getBoundingClientRect();
      const navs = [...document.querySelectorAll("nav")].filter((nav) => {
        const box = nav.getBoundingClientRect();
        return box.height > 0 && box.bottom >= window.innerHeight - 1;
      });
      const navTop = navs.length ? navs[0].getBoundingClientRect().top : window.innerHeight;
      return { payBottom: Math.round(pay.bottom), navTop: Math.round(navTop), clear: pay.bottom <= navTop };
    });
    console.log(`mobile ${width}: overflow=${overflow} payVsBottomNav=${JSON.stringify(payVisible)}`);
    await shot(page, `phase3-checkout-mobile-${width}-end.png`);
    await context.close();
  }

  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await page.addStyleTag({ content: "" }).catch(() => {});
    await goto(page, "/dev/student-plans?view=review&plan=yearly");
    await page.addStyleTag({ content: "html { font-size: 125% !important; }" });
    await page.waitForTimeout(300);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    console.log(`enlarged text 125%: overflow=${overflow}`);
    await shot(page, "phase3-checkout-mobile-390-enlarged.png", true);
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
