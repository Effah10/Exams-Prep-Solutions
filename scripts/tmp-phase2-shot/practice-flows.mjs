// Browser checks for untimed objective practice in dev fixture mode (/dev/student-practice).
// FIXTURE ONLY: server actions answer from a local fixture bank. No Supabase, no database.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-practice");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const SETUP = "/dev/student-practice";
// Explanation text must never reach the browser before a check, in any response (including JS chunks).
const SECRETS = ["Happiness names a thing", "means the same as", "Third-person singular", "antonym of ancient"];
// Answer-key values must never appear in data responses (HTML, RSC flight, action replies). Client code
// legitimately contains the property name, so JS chunks are excluded from this marker check.
const KEY_MARKERS = [/"correctOptionId":"fo-/, /"correct":(true|false)/, /"isCorrect":/];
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

const layout = (page) =>
  page.evaluate(() => ({
    overflowX: document.documentElement.scrollWidth > innerWidth + 1,
    smallTargets: [...document.querySelectorAll("main a, main button, main select")]
      .filter((el) => el.getBoundingClientRect().height > 0)
      .map((el) => ({ h: Math.round(el.getBoundingClientRect().height), t: (el.textContent || "").trim().slice(0, 30) }))
      .filter((x) => x.h < 24),
  }));

async function assertLayout(page, label) {
  const l = await layout(page);
  check(`${label}: no horizontal overflow`, !l.overflowX);
  check(`${label}: no tiny targets`, l.smallTargets.length === 0, JSON.stringify(l.smallTargets));
}

const option = (page, text) => page.locator("main [role=radio]", { hasText: text });
const tally = (page) => page.getByTestId("practice-tally").innerText();
const FEEDBACK = "[data-testid=practice-feedback]";
const crumbs = (page) =>
  page.evaluate(() => {
    const list = document.querySelector('nav ol[class*="crumbList"]');
    return list ? [...list.querySelectorAll("li")].map((li) => li.textContent.replace("›", "").trim()).join(" › ") : "";
  });
const activeNav = (page) => page.evaluate(() => [...document.querySelectorAll('a[aria-current="page"]')].filter((a) => a.getBoundingClientRect().width > 0).map((a) => a.textContent.trim()).filter(Boolean));

async function startSession(page, query = "") {
  await go(page, `${SETUP}${query}`);
  await page.getByRole("button", { name: "Start practice" }).click();
  await page.waitForURL(/\/dev\/student-practice\/session\?attemptId=/, { timeout: 30000 });
  await page.waitForLoadState("networkidle");
  await page.locator("main [role=radio]").first().waitFor();
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();

  // Record every response body so secrecy covers HTML, RSC flight data and server-action replies.
  const bodies = [];
  const actionPosts = [];
  p.on("request", (req) => {
    if (req.method() === "POST" && req.headers()["next-action"]) actionPosts.push(req.url());
  });
  p.on("response", async (res) => {
    try {
      const type = res.headers()["content-type"] || "";
      if (/html|text\/x-component|json|javascript|text\/plain/.test(type)) bodies.push({ url: res.url(), text: await res.text() });
    } catch {
      /* body unavailable for redirects */
    }
  });
  const leaked = () =>
    bodies
      .filter(
        (b) =>
          SECRETS.some((s) => b.text.includes(s)) ||
          (!/\/_next\/static\//.test(b.url) && KEY_MARKERS.some((re) => re.test(b.text.replace(/\\"/g, '"')))),
      )
      .map((b) => b.url);

  // ---------------------------------------------------------------- Setup
  await go(p, SETUP);
  await assertLayout(p, "setup desktop");
  check("setup uses the accessible dropdown, not native selects", (await p.locator("main select").count()) === 0 && (await p.locator("main button[aria-haspopup=listbox]").count()) >= 1);
  check("setup shows available count", (await p.getByText("5 published objective questions are available.").count()) === 1);
  check("session summary lists the choice", /All available topics[\s\S]*5 questions[\s\S]*Untimed practice/.test(await p.locator("main").innerText()));
  check("setup breadcrumb names subject and page", (await crumbs(p)) === "Subjects › English Language › Practice setup", await crumbs(p));
  check("sidebar marks Subjects active on setup", (await activeNav(p)).join("|") === "Subjects", (await activeNav(p)).join("|"));
  check("setup does not promise instant feedback", !/feedback after each answer/i.test(await p.locator("main").innerText()));
  const setupBoxes = await p.evaluate(() => {
    const summary = [...document.querySelectorAll("main section")].find((s) => /Session summary/.test(s.textContent));
    const start = [...document.querySelectorAll("main button")].find((b) => b.textContent.includes("Start practice"));
    const choose = [...document.querySelectorAll("main section")].find((s) => /Choose your practice/.test(s.textContent));
    const r = (el) => el?.getBoundingClientRect();
    return { summary: r(summary), choose: r(choose), startInSummary: Boolean(summary?.contains(start)) };
  });
  check("setup: summary panel sits right of the configuration panel", setupBoxes.summary && setupBoxes.choose && setupBoxes.summary.left > setupBoxes.choose.right - 1 && setupBoxes.choose.width > setupBoxes.summary.width, JSON.stringify(setupBoxes));
  check("setup: Start sits in the summary panel", setupBoxes.startInSummary);
  await shot(p, "setup-desktop.png");

  const topicTrigger = p.locator("main button[aria-haspopup=listbox]").first();
  await topicTrigger.click();
  check("topic menu offers all-topics and both topics", (await p.locator("[role=listbox] [role=option]").count()) === 3);
  await p.waitForTimeout(400);
  await shot(p, "setup-topic-open.png");
  await p.locator("[role=listbox] [role=option]", { hasText: "Grammar" }).click();
  check("topic change updates available count", (await p.getByText("2 published objective questions are available.").count()) === 1);
  await topicTrigger.focus();
  await p.keyboard.press("Enter");
  await p.keyboard.press("Home");
  await p.keyboard.press("Enter");
  check("keyboard selects all topics again", (await topicTrigger.innerText()).includes("All available topics"));

  // ---------------------------------------------------------------- Setup states
  await go(p, `${SETUP}?single=1`);
  const singleText = await p.locator("main").innerText();
  check("single topic and question: no dropdowns", (await p.locator("main button[aria-haspopup=listbox]").count()) === 0);
  check("single topic preselected with singular wording", singleText.includes("Grammar") && singleText.includes("1 question") && singleText.includes("1 published objective question is available."), singleText.slice(0, 400));
  check("single: hidden topic explained", singleText.includes("1 topic without published objective questions is not listed."));
  check("single: topic and count shown as static values", (await p.getByTestId("topic-static").innerText()).includes("Grammar") && (await p.getByTestId("count-static").innerText()).includes("1 question"));
  check("single: explicit start button, not auto-started", (await p.getByRole("button", { name: "Start practice" }).isEnabled()) && p.url().includes(SETUP));
  await shot(p, "setup-single.png");
  await p.getByRole("button", { name: "Start practice" }).click();
  await p.waitForURL(/session\?attemptId=/, { timeout: 30000 });
  await p.locator("main [role=radio]").first().waitFor();
  check("single-question session opens with 1 question", (await p.getByText("Question 1 of 1").count()) === 1);
  check("single question: no Previous/Next or navigator", (await p.getByRole("button", { name: /^(Previous|Next)$/ }).count()) === 0 && (await p.getByRole("button", { name: /^Question 1,/ }).count()) === 0);
  check("single question: exactly one Finish action", (await p.getByRole("button", { name: "Finish practice" }).count()) === 1);
  await p.locator("main [role=radio]").first().click();
  await p.getByRole("button", { name: "Check answer" }).click();
  await p.locator(FEEDBACK).waitFor({ timeout: 20000 });
  check("single question: finish hint after checking", (await p.getByText("Finish when you are ready to see your result.").count()) === 1);
  await shot(p, "session-single-checked.png");

  await go(p, `${SETUP}?topic=ft-2`);
  check("?topic preselects that topic", (await p.locator("main button[aria-haspopup=listbox]").first().innerText()).includes("Grammar"));

  await go(p, `${SETUP}?access=required`);
  const req = await p.locator("main").innerText();
  check("access notice title and body", req.includes("Practice access required") && req.includes("You need an active trial or subscription to start practising."));
  check("no testing or live-practice wording", !/live practice|enabled for testing/i.test(req));
  check("access notice links to plans and support", (await p.getByRole("link", { name: "View plans" }).count()) === 1 && (await p.getByRole("link", { name: "Contact support" }).count()) === 1);
  check("selection stays visible when restricted", (await p.locator("main button[aria-haspopup=listbox]").count()) >= 1 && /session summary/i.test(req));
  const startBtn = p.getByRole("button", { name: "Start practice" });
  const reasonId = await startBtn.getAttribute("aria-describedby");
  check("start disabled with an explained reason", (await startBtn.isDisabled()) && Boolean(reasonId) && (await p.locator(`[id="${reasonId}"]`).innerText()).includes("active trial or subscription"));
  check("access warning appears once", (req.match(/active trial or subscription/g) || []).length === 1, String((req.match(/active trial or subscription/g) || []).length));
  check("no checkout or payment wording", !/checkout|pay now|payment/i.test(req));
  await assertLayout(p, "setup access required");
  await shot(p, "setup-access-required.png");

  await go(p, `${SETUP}?access=unknown`);
  const unk = await p.locator("main").innerText();
  check("failed access lookup is distinguished", unk.includes("We couldn’t check your practice access") && !unk.includes("Practice access required") && (await p.getByRole("button", { name: "Try again" }).count()) >= 1);
  await shot(p, "setup-access-unknown.png");

  await go(p, `${SETUP}?resume=1`);
  check("resume offered when a session is unfinished", (await p.getByRole("link", { name: "Resume practice" }).count()) === 1 && (await p.getByRole("button", { name: "Start a new practice" }).count()) === 1);
  await shot(p, "setup-resume.png");

  await go(p, SETUP);

  // ---------------------------------------------------------------- Start + secrecy before checking
  bodies.length = 0;
  await p.getByRole("button", { name: "Start practice" }).click();
  await p.waitForURL(/session\?attemptId=/, { timeout: 30000 });
  await p.waitForLoadState("networkidle");
  await p.locator("main [role=radio]").first().waitFor();
  await p.waitForTimeout(300);
  check("no explanation or answer key in any response before checking", leaked().length === 0, leaked().join(", "));
  const html = await p.content();
  check("no explanation or answer key in the DOM before checking", !SECRETS.some((s) => html.includes(s)) && !KEY_MARKERS.some((re) => re.test(html)));
  check("secrecy scan saw the page and chunks", bodies.some((b) => /_next\/static/.test(b.url)) && bodies.some((b) => b.url.includes("/session")), String(bodies.length));
  const stored = await p.evaluate(() => sessionStorage.getItem(`eps-fixture-practice:${new URL(location.href).searchParams.get("attemptId")}`) ?? "");
  check("fixture session found in storage", stored.length > 0);
  check("no answer key in client storage before checking", !stored.includes("explanation") && !stored.includes("correctOptionId") && !stored.includes('"correct"'), stored.slice(0, 600));
  check("opens on question 1 of 5", (await p.getByText("Question 1 of 5").count()) === 1);
  check("tally starts at 0 checked", /0 of 5 checked · 0 correct/.test(await tally(p)));
  check("check disabled until an answer is chosen", await p.getByRole("button", { name: "Check answer" }).isDisabled());
  check("session breadcrumb names subject and page", (await crumbs(p)) === "Subjects › English Language › Practice", await crumbs(p));
  check("sidebar marks Subjects active in session", (await activeNav(p)).join("|") === "Subjects", (await activeNav(p)).join("|"));
  check("session: exactly one Finish action", (await p.getByRole("button", { name: "Finish practice" }).count()) === 1);
  check("session: leave and resume later kept", (await p.getByRole("link", { name: "Leave and resume later" }).count()) === 1);
  check("session: current question marked in navigator", (await p.locator('main button[aria-current="true"]').count()) === 1);
  const railBox = await p.evaluate(() => {
    const q = document.querySelector("#practice-question-heading")?.closest("section")?.getBoundingClientRect();
    const rail = document.querySelector("aside[aria-label='Session progress']")?.getBoundingClientRect();
    return { q, rail };
  });
  check("session: progress panel sits right of the question panel", railBox.q && railBox.rail && railBox.rail.left >= railBox.q.right - 1, JSON.stringify(railBox));
  await shot(p, "session-start.png");

  // ---------------------------------------------------------------- Incorrect answer
  await option(p, "Quickly").click();
  check("chosen option marked selected", (await option(p, "Quickly").getAttribute("aria-checked")) === "true");
  await shot(p, "session-selected.png");
  await p.getByRole("button", { name: "Check answer" }).click();
  await p.locator(FEEDBACK).waitFor({ timeout: 20000 });
  const fb1 = await p.locator(FEEDBACK).innerText();
  check("incorrect feedback names correct label", fb1.includes("Not quite. The correct answer is B."), fb1);
  check("approved explanation shown after checking", fb1.includes("Happiness names a thing"), fb1);
  await p.waitForTimeout(300);
  check("control: the same scan detects the explanation once the check reply arrives", leaked().length > 0);
  check("correct option highlighted", (await option(p, "Happiness").getAttribute("data-state")) === "correct");
  check("wrong choice highlighted as your answer", (await option(p, "Quickly").getAttribute("data-state")) === "incorrect" && (await option(p, "Quickly").innerText()).includes("Your answer"));
  check("options locked after checking", await option(p, "Run").isDisabled());
  check("feedback receives focus", await p.evaluate(() => document.activeElement?.getAttribute("data-tone") != null));
  check("tally counts the incorrect check", /1 of 5 checked · 0 correct/.test(await tally(p)));
  await shot(p, "feedback-incorrect.png");

  // ---------------------------------------------------------------- Correct answer + double click
  await p.getByRole("button", { name: "Next question" }).click();
  check("next question moves to 2 of 5", (await p.getByText("Question 2 of 5").count()) === 1);
  await option(p, "Start").click();
  actionPosts.length = 0;
  await p.getByRole("button", { name: "Check answer" }).dblclick();
  await p.locator(`${FEEDBACK}[data-tone=correct]`).waitFor({ timeout: 20000 });
  await p.waitForTimeout(500);
  check("double click sends one check request", actionPosts.length === 1, String(actionPosts.length));
  check("tally counts the double-clicked answer once", /2 of 5 checked · 1 correct/.test(await tally(p)), await tally(p));
  const fb2 = await p.locator(FEEDBACK).innerText();
  check("correct feedback shown", fb2.startsWith("Correct"), fb2);
  check("multiline explanation rendered as paragraphs", (await p.locator(`${FEEDBACK} p`).count()) >= 4 && (await p.locator(`${FEEDBACK} strong`).innerText()) === "Start");
  await shot(p, "feedback-correct.png");

  // ---------------------------------------------------------------- Resume after reload
  await p.reload({ waitUntil: "networkidle" });
  await p.locator("main [role=radio]").first().waitFor();
  check("reload resumes on first unchecked question (3 of 5)", (await p.getByText("Question 3 of 5").count()) === 1);
  check("resume note shown", (await p.getByText("Welcome back.").count()) === 1);
  check("resumed tally preserved", /2 of 5 checked · 1 correct/.test(await tally(p)));
  check("navigator shows correct/incorrect states", (await p.getByRole("button", { name: "Question 1, incorrect" }).count()) === 1 && (await p.getByRole("button", { name: "Question 2, correct" }).count()) === 1);
  await p.getByRole("button", { name: "Question 1, incorrect" }).click();
  check("checked answer stays locked after resume", (await option(p, "Quickly").getAttribute("data-state")) === "incorrect" && (await option(p, "Quickly").isDisabled()));
  await shot(p, "resumed-review-q1.png");

  // ---------------------------------------------------------------- Failure + retry keeps choice
  const url = new URL(p.url());
  url.searchParams.set("failCheck", "1");
  await go(p, `${url.pathname}${url.search}`);
  await option(p, "She goes to school.").click();
  await p.getByRole("button", { name: "Check answer" }).click();
  await p.locator("main [role=alert]").waitFor({ timeout: 20000 });
  check("check failure explained", (await p.locator("main [role=alert]").innerText()).includes("We could not check that answer"));
  check("choice kept after failure", (await option(p, "She goes to school.").getAttribute("aria-checked")) === "true");
  check("failure does not count", /2 of 5 checked/.test(await tally(p)));
  await shot(p, "check-failed.png");
  await p.getByRole("button", { name: "Try checking again" }).click();
  await p.locator(`${FEEDBACK}[data-tone=correct]`).waitFor({ timeout: 20000 });
  check("retry succeeds", /3 of 5 checked · 2 correct/.test(await tally(p)));

  // ---------------------------------------------------------------- Missing explanation
  await p.getByRole("button", { name: "Next question" }).click();
  await option(p, "sun").click();
  await p.getByRole("button", { name: "Check answer" }).click();
  await p.locator(FEEDBACK).waitFor({ timeout: 20000 });
  check("missing explanation handled", (await p.getByText("No explanation was supplied").count()) === 1);

  // ---------------------------------------------------------------- Finish + totals
  await p.getByRole("button", { name: "Finish practice" }).last().click();
  const confirm = await p.locator("[data-testid=finish-confirm]").innerText();
  check("finish confirmation counts unchecked", confirm.includes("4 checked") && confirm.includes("1 question has not been checked"), confirm);
  await shot(p, "finish-confirm.png");
  await p.getByRole("button", { name: "Finish now" }).click();
  await p.waitForURL(/\/dev\/student-practice\/results/, { timeout: 30000 });
  await p.waitForLoadState("networkidle");
  const main = await p.locator("main").innerText();
  check("results score 2 of 5", main.includes("2 correct out of 5"), main.slice(0, 200));
  check("results percentage 40%", main.includes("40%"));
  const stats = await p.locator("main dl").first().evaluate((dl) => [...dl.querySelectorAll("div")].map((d) => d.textContent.trim()));
  check("results counts 2/2/1", stats.join("|") === "Correct2|Incorrect2|Unanswered1", stats.join("|"));
  check("results breadcrumb names subject and page", (await crumbs(p)) === "Subjects › English Language › Results", await crumbs(p));
  check("results: no mastery or insight claims", !/mastery|mastered|strength|weakness|you should focus/i.test(main));
  const again = p.getByRole("link", { name: "Practise again" });
  check("results: Practise again opens setup, not a new attempt", (await again.count()) === 1 && (await again.getAttribute("href")).startsWith("/dev/student-practice") && !(await again.getAttribute("href")).includes("session"));
  check("results: Back to subject and Dashboard links", (await p.getByRole("link", { name: "Back to subject" }).count()) >= 1 && (await p.getByRole("link", { name: "Go to dashboard" }).count()) === 1);
  const items = p.locator("main details");
  check("review lists all five questions", (await items.count()) === 5);
  const openStates = await items.evaluateAll((els) => els.map((el) => el.open));
  check("review opens incorrect and unanswered items only", openStates.join(",") === "true,false,false,true,true", openStates.join(","));
  check("review shows unanswered question with explanation", (await items.nth(4).innerText()).includes("No answer") && (await items.nth(4).innerText()).includes("antonym of ancient"));
  check("incorrect item shows both answers", /Your answer[\s\S]*Quickly[\s\S]*Correct answer[\s\S]*Happiness/i.test(await items.nth(0).innerText()), await items.nth(0).innerText());
  await items.nth(1).locator("summary").click();
  const correctItem = await items.nth(1).innerText();
  check("correct item does not repeat the correct answer", /Your answer \(correct\)/i.test(correctItem) && !/Correct answer/i.test(correctItem), correctItem);
  await p.getByRole("button", { name: "Expand all" }).click();
  check("expand all opens every item", (await items.evaluateAll((els) => els.every((el) => el.open))) && (await p.getByRole("button", { name: "Collapse all" }).count()) === 1);
  await items.nth(2).locator("summary").focus();
  await p.keyboard.press("Enter");
  check("review items toggle with the keyboard", (await items.nth(2).evaluate((el) => el.open)) === false);
  await assertLayout(p, "results desktop");
  await p.evaluate(() => scrollTo(0, 0));
  await shot(p, "results-desktop.png");
  await p.getByRole("button", { name: "Expand all" }).click();
  await p.getByRole("button", { name: "Collapse all" }).click();
  await p.evaluate(() => scrollTo(0, 0));
  await shot(p, "results-collapsed.png");
  await again.click();
  await p.waitForURL(/\/dev\/student-practice(\?|$)/, { timeout: 30000 });
  check("Practise again lands on setup for the subject", (await p.getByRole("button", { name: "Start practice" }).count()) === 1);

  // ---------------------------------------------------------------- Answer checking unavailable (pre-019 fallback)
  await startSession(p);
  const fallbackUrl = new URL(p.url());
  fallbackUrl.searchParams.set("noCheck", "1");
  await go(p, `${fallbackUrl.pathname}${fallbackUrl.search}`);
  await option(p, "Happiness").click();
  await p.getByRole("button", { name: "Check answer" }).click();
  await p.getByText("Instant feedback isn’t available right now.").waitFor({ timeout: 20000 });
  check("fallback saves and moves on without revealing the answer", (await p.getByText("Question 2 of 5").count()) === 1 && (await p.locator(FEEDBACK).count()) === 0);
  await shot(p, "fallback-saved.png");
  await p.getByRole("button", { name: "Question 1, answered" }).click();
  check("fallback keeps the saved choice", (await option(p, "Happiness").getAttribute("aria-checked")) === "true" && (await p.getByText("Answer saved. It will be marked when you finish.").count()) === 1);
  await p.getByRole("button", { name: "Finish practice" }).last().click();
  const fbConfirm = await p.locator("[data-testid=finish-confirm]").innerText();
  check("fallback confirmation counts saved answers", fbConfirm.includes("Answered: 1") && fbConfirm.includes("Unanswered: 4"), fbConfirm);
  await p.getByRole("button", { name: "Finish now" }).click();
  await p.waitForURL(/\/dev\/student-practice\/results/, { timeout: 30000 });
  check("fallback results mark the saved answer", (await p.locator("main").innerText()).includes("1 correct out of 5"));

  // ---------------------------------------------------------------- Mobile, dark, locales
  for (const [width, height] of [[820, 1180], [390, 844], [360, 780]]) {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: width < 800, hasTouch: true });
    const m = await c.newPage();
    await go(m, SETUP);
    await assertLayout(m, `setup ${width}`);
    await shot(m, `setup-${width}.png`);
    await go(m, `${SETUP}?access=required`);
    await assertLayout(m, `setup access ${width}`);
    await shot(m, `setup-access-${width}.png`);
    await go(m, SETUP);
    await m.locator("main button[aria-haspopup=listbox]").first().click();
    await m.waitForTimeout(400);
    const menu = await m.locator("[role=listbox]").boundingBox();
    check(`topic menu fits the ${width}px viewport`, menu && menu.x >= 0 && menu.x + menu.width <= width + 1);
    await shot(m, `setup-menu-${width}.png`);
    await m.keyboard.press("Escape");
    await startSession(m);
    await option(m, "Quickly").click();
    await m.getByRole("button", { name: "Check answer" }).click();
    await m.locator(FEEDBACK).waitFor({ timeout: 20000 });
    await m.waitForTimeout(400);
    const clear = await m.evaluate((sel) => {
      const top = document.querySelector(sel).getBoundingClientRect().top;
      const bar = document.querySelector('header[class*="topbar"]')?.getBoundingClientRect().bottom ?? 0;
      return { top, bar };
    }, FEEDBACK);
    check(`feedback not hidden under the fixed header (${width})`, clear.top >= clear.bar - 1, JSON.stringify(clear));
    await assertLayout(m, `feedback ${width}`);
    await shot(m, `feedback-${width}.png`);
    await m.getByRole("button", { name: "Finish practice" }).click();
    await m.getByRole("button", { name: "Finish now" }).click();
    await m.waitForURL(/results/, { timeout: 30000 });
    await m.locator("main details").first().waitFor();
    await assertLayout(m, `results ${width}`);
    await shot(m, `results-${width}.png`);
    await c.close();
  }

  const wide = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const wp = await wide.newPage();
  await go(wp, SETUP);
  await assertLayout(wp, "setup 1920");
  await shot(wp, "setup-1920.png");
  await startSession(wp);
  await option(wp, "Happiness").click();
  await wp.getByRole("button", { name: "Check answer" }).click();
  await wp.locator(FEEDBACK).waitFor({ timeout: 20000 });
  const reading = await wp.evaluate(() => document.querySelector("main [role=radiogroup]").getBoundingClientRect().width);
  check("1920: question text keeps a comfortable reading width", reading <= 46 * 16 + 1, String(reading));
  await shot(wp, "feedback-1920.png");
  await wp.getByRole("button", { name: "Finish practice" }).click();
  await wp.getByRole("button", { name: "Finish now" }).click();
  await wp.waitForURL(/results/, { timeout: 30000 });
  await wp.locator("main details").first().waitFor();
  await shot(wp, "results-1920.png");
  await wide.close();

  const d = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const dp = await d.newPage();
  await go(dp, `${SETUP}?theme=dark&access=required`);
  await shot(dp, "setup-access-dark.png");
  await go(dp, `${SETUP}?theme=dark`);
  await dp.locator("main button[aria-haspopup=listbox]").first().click();
  await dp.waitForTimeout(400);
  const menuStyle = await dp.locator("[role=listbox]").evaluate((el) => {
    const style = getComputedStyle(el.parentElement);
    return { bg: style.backgroundColor, opacity: style.opacity };
  });
  check("dark theme dropdown menu is opaque and dark", /^rgb\(/.test(menuStyle.bg) && Number(menuStyle.bg.match(/\d+/)[0]) < 60 && menuStyle.opacity === "1", JSON.stringify(menuStyle));
  await shot(dp, "setup-dark-menu.png");
  await dp.keyboard.press("Escape");
  await shot(dp, "setup-dark.png");
  await dp.getByRole("button", { name: "Start practice" }).click();
  await dp.waitForURL(/session/);
  await dp.goto(`${dp.url()}&theme=dark`, { waitUntil: "networkidle" });
  await option(dp, "Quickly").click();
  await dp.getByRole("button", { name: "Check answer" }).click();
  await dp.locator(FEEDBACK).waitFor({ timeout: 20000 });
  await shot(dp, "feedback-dark.png");
  await dp.getByRole("button", { name: "Finish practice" }).click();
  await dp.getByRole("button", { name: "Finish now" }).click();
  await dp.waitForURL(/results/, { timeout: 30000 });
  await dp.goto(`${dp.url()}&theme=dark`, { waitUntil: "networkidle" });
  await dp.locator("main details").first().waitFor();
  await shot(dp, "results-dark.png");
  await d.close();

  for (const locale of ["fr", "it"]) {
    const lc = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await lc.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    const lp = await lc.newPage();
    await go(lp, SETUP);
    const startName = locale === "fr" ? "Commencer l’entraînement" : "Inizia la pratica";
    await lp.getByRole("button", { name: startName }).click();
    await lp.waitForURL(/session/);
    await lp.locator("main [role=radio]").first().waitFor();
    check(`question content not translated (${locale})`, (await lp.locator("main").innerText()).includes("Which word is a noun?"));
    await option(lp, "Quickly").click();
    await lp.locator("main button[aria-busy]").first().click();
    await lp.locator(FEEDBACK).waitFor({ timeout: 20000 });
    const text = await lp.locator(FEEDBACK).innerText();
    check(`feedback chrome translated (${locale})`, !text.includes("Not quite") && text.includes("Happiness names a thing"), text);
    await assertLayout(lp, `feedback ${locale}`);
    await shot(lp, `feedback-${locale}.png`);
    await lc.close();
  }

  await ctx.close();
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
