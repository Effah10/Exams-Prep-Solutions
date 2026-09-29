// Browser checks for the student practice entry points (subject detail + dashboard fixtures). No database involved.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-entry");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const SUBJECT = "/dev/student-subjects?slug=english-language";
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

async function go(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForTimeout(200);
}

const shot = (page, name) => page.screenshot({ path: join(outDir, name), fullPage: true });
const main = (page) => page.locator("main").innerText();
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

async function run() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();

  // Available
  await go(p, SUBJECT);
  const start = p.getByRole("link", { name: "Start practice" });
  check("available: Start practice is a primary link", (await start.count()) === 1);
  check("available: start links to the setup page", /\/practice/.test((await start.getAttribute("href")) ?? ""));
  check("available: count shown with correct plural", /published objective questions? (is|are) ready/.test(await main(p)));
  const topicLinks = p.getByRole("link", { name: /^Practise/ });
  check("per-topic practise links exist", (await topicLinks.count()) >= 1);
  check("per-topic link preselects its topic", /[?&]topic=/.test((await topicLinks.first().getAttribute("href")) ?? ""));
  check("no answers rendered on the subject page", !/Correct answer|Explanation/i.test(await main(p)));
  check("subject page does not promise instant feedback", !/feedback after each answer/i.test(await main(p)));
  const crumb = await p.evaluate(() => [...(document.querySelector('nav ol[class*="crumbList"]')?.querySelectorAll("li") ?? [])].map((li) => li.textContent.replace("›", "").trim()).join(" › "));
  check("subject breadcrumb names the subject", crumb === "Subjects › English Language", crumb);
  const cols = await p.evaluate(() => {
    const practice = document.querySelector("#student-subject-practice")?.closest("section")?.getBoundingClientRect();
    const topics = document.querySelector("#student-subject-topics")?.closest("section")?.getBoundingClientRect();
    return { practice, topics };
  });
  check("subject: practice panel sits beside the topics on desktop", cols.practice && cols.topics && cols.practice.left >= cols.topics.right - 1, JSON.stringify(cols));
  await shot(p, "subject-available.png");
  await p.setViewportSize({ width: 1920, height: 1080 });
  await go(p, SUBJECT);
  await shot(p, "subject-1920.png");
  await p.setViewportSize({ width: 1280, height: 900 });

  await go(p, `${SUBJECT}&practice=required`);
  const body = await main(p);
  check("access required: title and body", body.includes("Practice access required") && body.includes("You need an active trial or subscription to start practising."));
  check("access required: View plans primary + Open practice secondary", (await p.getByRole("link", { name: "View plans" }).count()) >= 1 && (await p.getByRole("link", { name: "Open practice" }).count()) === 1);
  check("access required: no Start practice", (await p.getByRole("link", { name: "Start practice" }).count()) === 0);
  check("access required: no testing wording", !/enabled for testing|live practice/i.test(body));
  await shot(p, "subject-access-required.png");

  await go(p, `${SUBJECT}&practice=resume`);
  check("resume: Resume practice shown first", (await p.getByRole("link", { name: "Resume practice" }).count()) === 1 && (await main(p)).includes("You have unfinished practice"));
  check("resume: start-new offered as well", (await p.getByRole("link", { name: "Start a new practice" }).count()) === 1);
  await shot(p, "subject-resume.png");

  await go(p, `${SUBJECT}&practice=empty`);
  check("empty: explains there are no questions", (await main(p)).includes("No published objective questions are available"));
  check("empty: no start link", (await p.getByRole("link", { name: "Start practice" }).count()) === 0);
  await shot(p, "subject-empty.png");

  await go(p, `${SUBJECT}&practice=error`);
  check("error: lookup failure is distinct from access", (await main(p)).includes("couldn’t check practice") && !(await main(p)).includes("Practice access required"));
  await shot(p, "subject-error.png");

  await go(p, `${SUBJECT}&theme=dark`);
  const bg = await p.getByRole("link", { name: "Start practice" }).evaluate((el) => getComputedStyle(el).backgroundColor);
  check("dark: Start practice keeps a solid fill", /^rgb\(/.test(bg), bg);
  await shot(p, "subject-dark.png");

  // Dashboard
  await go(p, "/dev/student-dashboard?pins=1");
  let dash = await main(p);
  check("dashboard with pins: no 'Choose your first subject'", !dash.includes("Choose your first subject"));
  check("dashboard with pins: points at the first pinned subject", /Practise English Language/.test(dash) && (await p.getByRole("link", { name: /Open English Language/ }).count()) >= 1);
  check("dashboard: skips a pinned subject with no eligible questions", !/Practise Mathematics/.test(dash));
  check("dashboard: honest practice-available copy", /Practice available/i.test(dash) && dash.includes("12 objective questions are ready to practise.") && dash.includes("1 other subject also has practice available."), dash.slice(0, 600));
  check("dashboard: no invented 'latest' claim", !/latest practice|newest|recently published|just published/i.test(dash));
  await shot(p, "dashboard-pinned.png");
  await go(p, "/dev/student-dashboard?pins=1&resume=1");
  check("dashboard: resume comes first", (await main(p)).includes("Continue practice") && !/Practice available/i.test(await main(p)));
  await go(p, "/dev/student-dashboard?pins=1&practice=none");
  const none = await main(p);
  check("dashboard: browse fallback when nothing is eligible", none.includes("Browse subjects") && !/Practise (English|Mathematics|Biology)/.test(none));
  await shot(p, "dashboard-browse.png");
  await go(p, "/dev/student-dashboard?practice=error");
  check("dashboard: lookup failure without pins asks to choose subjects", (await main(p)).includes("Choose your subjects"));
  await shot(p, "dashboard-no-pins.png");

  for (const locale of ["fr", "it"]) {
    await ctx.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    await go(p, `${SUBJECT}&practice=required`);
    const text = await main(p);
    check(`${locale}: access notice translated`, !text.includes("Practice access required") && !text.includes("View plans"));
    check(`${locale}: no overflow`, !(await overflow(p)));
    await shot(p, `subject-required-${locale}.png`);
    await go(p, "/dev/student-dashboard?pins=1");
    check(`${locale}: dashboard pinned card translated`, !(await main(p)).includes("Practise English Language"));
  }
  await ctx.close();

  for (const [width, height] of [[390, 844], [360, 780]]) {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const m = await c.newPage();
    await go(m, SUBJECT);
    check(`${width}px subject: no overflow`, !(await overflow(m)));
    const box = await m.getByRole("link", { name: "Start practice" }).boundingBox();
    check(`${width}px subject: Start practice is a comfortable target`, box && box.height >= 40, JSON.stringify(box));
    await shot(m, `subject-${width}.png`);
    await go(m, `${SUBJECT}&practice=required`);
    check(`${width}px access required: no overflow`, !(await overflow(m)));
    await shot(m, `subject-required-${width}.png`);
    await c.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
