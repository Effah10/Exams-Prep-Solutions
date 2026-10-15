/**
 * Behaviour checks for objective session saving on the real student pages, against the persistent isolated database
 * through the local Supabase shim (start shim.mjs and a dev server pointed at it first). No live Supabase, no AI calls.
 *
 *   node scripts/local-objective-session-verify/run.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORRECT, ID, opt, PAPER_QUESTIONS } from "./fixture.mjs";
import { attemptRow, BASE, closeDb, db, openBrowser, sessionCookie, shim, sleep, startLearn, startMock, startPastPaper, storedSelections } from "./lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const shots = path.join(__dirname, "artifacts", "screens");
fs.mkdirSync(shots, { recursive: true });

const results = [];
function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${ok || !detail ? "" : `  -- ${String(detail).slice(0, 400)}`}`);
}

async function waitFor(predicate, timeoutMs = 15000, stepMs = 40) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(stepMs);
  }
  return null;
}

const faults = (list) => shim("/__control", { faults: list });
const resetLog = () => shim("/__control", { resetLog: true, faults: [] });
const rpcLog = async (name) => (await shim("/__log")).filter((entry) => entry.kind === "rpc" && entry.name === name);
const letterIndex = (letter) => ["A", "B", "C", "D"].indexOf(letter);
const TOTAL = PAPER_QUESTIONS.length;
const POS_BY_SOURCE = Object.fromEntries(PAPER_QUESTIONS.map(([pos, source]) => [source, pos]));

function heading(page, text) {
  return page.getByRole("heading", { name: text, exact: true });
}
function card(page, text) {
  return page.locator("main section[data-active]").filter({ has: heading(page, text) });
}
/** Past Paper card by original paper number (shown as “Original number N”). */
const ppCard = (page, source) => page.locator("main section[data-active]").filter({ has: page.getByText(`Original number ${source}`, { exact: true }) });
const ppPos = (source) => POS_BY_SOURCE[source];
const ppHeading = (source) => `Question ${ppPos(source)} of ${TOTAL}`;
const ppNav = (page, index) => page.getByRole("navigation", { name: "Questions" }).getByRole("button").nth(index);
const pager = (page, name) => page.locator("main").getByRole("button", { name, exact: true });
const sessionSaveLabel = async (page) => {
  const visible = page.getByTestId("session-save-status").locator('[data-visible="true"]');
  if ((await visible.count()) === 0) return "";
  return ((await visible.textContent()) ?? "").trim();
};

async function open(page, url) {
  await page.goto(`${BASE}${url}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.getByRole("radiogroup").first().waitFor({ timeout: 120000 });
  await page.waitForLoadState("networkidle").catch(() => {});
}

/** Click an option until the client save/check request actually starts (avoids pre-hydration no-ops). */
async function clickUntilAnswerRequest(page, locator, timeoutMs = 20000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const pending = page.waitForResponse((response) => response.url().includes("/api/student/objective-answer"), { timeout: 2500 }).catch(() => null);
    await locator.click({ force: true });
    if (await pending) return;
    await sleep(200);
  }
  throw new Error("option click did not start an answer request");
}

async function waitStored(attemptId, displayOrder, optionId, timeoutMs = 15000) {
  return waitFor(async () => (await storedSelections(attemptId))[displayOrder - 1]?.option_id === optionId, timeoutMs);
}

const secretPattern = /isCorrect|correctOptionId|correctLabel|EXPLAIN-/;

async function pastPaperScenarios(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([sessionCookie()]);
  const page = await context.newPage();
  const answerBodies = [];
  page.on("response", async (response) => {
    if (response.url().includes("/api/student/objective-answer")) answerBodies.push(await response.text().catch(() => ""));
  });

  // Paired desktop layout: session position in the heading, original paper number beside it.
  let session = await startPastPaper();
  await open(page, `/student/past-papers/${session.attemptId}`);
  const visibleHeadings = async () =>
    page.locator("main > section h2").evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  const visibleOriginals = async () =>
    page.locator("main > section").evaluateAll((nodes) =>
      nodes
        .filter((node) => node.getClientRects().length > 0)
        .map((node) => [...node.querySelectorAll("span")].map((span) => span.textContent).find((text) => text?.startsWith("Original number ")) ?? null),
    );
  check("desktop shows session positions for the first pair", JSON.stringify(await visibleHeadings()) === JSON.stringify([`Question 1 of ${TOTAL}`, `Question 2 of ${TOTAL}`]), JSON.stringify(await visibleHeadings()));
  check("desktop keeps original paper numbers beside the headings", JSON.stringify(await visibleOriginals()) === JSON.stringify(["Original number 3", "Original number 7"]), JSON.stringify(await visibleOriginals()));
  const stacked = await page.locator("main > section").evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()).map((box) => ({ top: Math.round(box.top), left: Math.round(box.left) })));
  check("the pair is stacked vertically, not side by side", stacked.length === 2 && stacked[0].left === stacked[1].left && stacked[1].top > stacked[0].top, JSON.stringify(stacked));
  check("each visible question card carries its own watermark", (await page.locator('main > section [data-testid="exam-watermark"]').count()) === 2);
  await pager(page, "Next").click();
  check("Next moves to the next pair", JSON.stringify(await visibleHeadings()) === JSON.stringify([`Question 3 of ${TOTAL}`, `Question 4 of ${TOTAL}`]), JSON.stringify(await visibleHeadings()));
  check("the next pair keeps its original paper numbers", JSON.stringify(await visibleOriginals()) === JSON.stringify(["Original number 8", "Original number 12"]), JSON.stringify(await visibleOriginals()));
  await pager(page, "Next").click();
  check("odd final page shows the single last question", JSON.stringify(await visibleHeadings()) === JSON.stringify([`Question 5 of ${TOTAL}`]), JSON.stringify(await visibleHeadings()));
  check("Next is disabled on the final page", await pager(page, "Next").isDisabled());
  await pager(page, "Previous").click();
  check("Previous returns to the previous pair", JSON.stringify(await visibleHeadings()) === JSON.stringify([`Question 3 of ${TOTAL}`, `Question 4 of ${TOTAL}`]));

  // Navigator opens the correct pair and focuses the chosen question.
  await ppNav(page, 1).click();
  await sleep(150);
  const focused = await page.evaluate(() => document.activeElement?.textContent);
  check("navigator opens the right pair", JSON.stringify(await visibleHeadings()) === JSON.stringify([`Question 1 of ${TOTAL}`, `Question 2 of ${TOTAL}`]));
  check("navigator focuses the selected (second) question's heading", focused === `Question 2 of ${TOTAL}`, focused);
  check("navigator marks the selected question as current", (await ppNav(page, 1).getAttribute("aria-current")) === "true");
  await ppNav(page, 4).click();
  await sleep(150);
  check("navigator to the odd last question focuses it", (await page.evaluate(() => document.activeElement?.textContent)) === `Question 5 of ${TOTAL}`);
  await ppNav(page, 0).click();

  // Rapid changes on one question while the first save is slow: one request at a time, newest choice wins.
  await resetLog();
  await faults([{ fn: "student_learning_save_answer", delayMs: 1200, times: 1 }]);
  const q1 = ppCard(page, 3);
  const t0 = Date.now();
  await q1.getByRole("radio").nth(0).click();
  await q1.getByRole("radio").nth(1).click();
  await q1.getByRole("radio").nth(2).click();
  const rapidMs = Date.now() - t0;
  check("three rapid choices on one question are accepted without waiting for saves", rapidMs < 900, `${rapidMs} ms`);
  check("the newest choice shows immediately", (await q1.getByRole("radio").nth(2).getAttribute("aria-checked")) === "true");
  check("the question stays usable while saving (no per-question Saving label)", (await q1.getByRole("status").count()) === 0 && (await q1.getByRole("radio").nth(3).isEnabled()));
  await sleep(550);
  check("session shows delayed Saving… near navigation", (await sessionSaveLabel(page)) === "Saving…", await sessionSaveLabel(page));
  await waitStored(session.attemptId, 1, opt(1, "C"));
  await sleep(300);
  const rapidLog = await rpcLog("student_learning_save_answer");
  check("intermediate choices collapse: two requests, the second only after the first returned", rapidLog.length === 2 && rapidLog[1].start >= rapidLog[0].end, JSON.stringify(rapidLog.map((entry) => [entry.start - rapidLog[0].start, entry.end - rapidLog[0].start, entry.args?.p_selection_revision])));
  const rows1 = await storedSelections(session.attemptId);
  check("the database keeps the newest choice and its revision", rows1[0].option_id === opt(1, "C") && rows1[0].revision === 3, JSON.stringify(rows1[0]));
  check("session reports All changes saved after success", (await waitFor(async () => (await sessionSaveLabel(page)) === "All changes saved")) !== null, await sessionSaveLabel(page));

  // Different questions save in parallel; navigation is never blocked while saving.
  await resetLog();
  await faults([{ fn: "student_learning_save_answer", delayMs: 1500, times: 3 }]);
  await ppCard(page, 7).getByRole("radio").nth(letterIndex(CORRECT[2])).click();
  const navStart = Date.now();
  await pager(page, "Next").click();
  await heading(page, ppHeading(8)).waitFor();
  const navMs = Date.now() - navStart;
  check("Next works immediately while a save is in flight", navMs < 500, `${navMs} ms`);
  await ppCard(page, 8).getByRole("radio").nth(letterIndex(CORRECT[3])).click();
  await ppCard(page, 12).getByRole("radio").nth(letterIndex(CORRECT[4])).click();
  await pager(page, "Previous").click();
  check("returning mid-save keeps the pending choice selected", (await ppCard(page, 7).getByRole("radio").nth(letterIndex(CORRECT[2])).getAttribute("aria-checked")) === "true");
  await waitStored(session.attemptId, 4, opt(4, CORRECT[4]));
  const parallel = await rpcLog("student_learning_save_answer");
  const overlap = parallel.length === 3 && parallel[1].start < parallel[0].end && parallel[2].start < parallel[0].end;
  check("saves on different questions run in parallel", overlap, JSON.stringify(parallel.map((entry) => [entry.start - parallel[0].start, entry.end - parallel[0].start])));
  const rows2 = await storedSelections(session.attemptId);
  check("all three answers are stored", rows2[1].option_id === opt(2, CORRECT[2]) && rows2[2].option_id === opt(3, CORRECT[3]) && rows2[3].option_id === opt(4, CORRECT[4]));

  // Failed save shows a compact recoverable error; Retry persists the same choice.
  await faults([{ fn: "student_learning_save_answer", mode: "error", times: 1 }]);
  await ppNav(page, 4).click();
  const last = ppCard(page, 15);
  await last.getByRole("radio").nth(0).click();
  const alert = await waitFor(async () => (await last.getByRole("alert").count()) > 0 && last.getByRole("alert").textContent());
  check("a failed save shows a compact error with Retry", alert && alert.includes("Not saved") && (await last.getByRole("button", { name: "Retry" }).isVisible()), alert);
  check("failed saves never claim All changes saved", (await sessionSaveLabel(page)) !== "All changes saved", await sessionSaveLabel(page));
  check("the failed choice stays selected", (await last.getByRole("radio").nth(0).getAttribute("aria-checked")) === "true");
  check("nothing is stored for the failed save", (await storedSelections(session.attemptId))[4].option_id === null);
  await last.getByRole("button", { name: "Retry" }).click();
  check("Retry stores the choice", Boolean(await waitStored(session.attemptId, 5, opt(5, "A"))));
  check("after Retry the session reports All changes saved", (await waitFor(async () => (await sessionSaveLabel(page)) === "All changes saved")) !== null, await sessionSaveLabel(page));

  // Flag, then refresh: selections, flags and revisions resume from the server.
  await ppNav(page, 2).click();
  await ppCard(page, 8).getByRole("button", { name: "Flag for review" }).click();
  await waitFor(async () => (await db()).query("select 1 from public.attempt_answers aa join public.attempt_questions aq on aq.id = aa.attempt_question_id where aq.attempt_id = $1 and aq.display_order = 3 and aa.flagged_at is not null", [session.attemptId]).then((r) => r.rowCount === 1));
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("radiogroup").first().waitFor();
  const navStates = await page.getByRole("navigation", { name: "Questions" }).getByRole("button").evaluateAll((nodes) => nodes.map((node) => [node.textContent, node.dataset.state, node.dataset.flagged]));
  check("after refresh the navigator shows answered and flagged states", JSON.stringify(navStates) === JSON.stringify([["3", "saved", "false"], ["7", "saved", "false"], ["8", "saved", "true"], ["12", "saved", "false"], ["15", "saved", "false"]]), JSON.stringify(navStates));
  await ppNav(page, 0).click();
  check("after refresh the stored choice is selected", (await ppCard(page, 3).getByRole("radio").nth(2).getAttribute("aria-checked")) === "true");
  await ppCard(page, 3).getByRole("radio").nth(letterIndex(CORRECT[1])).click();
  await waitStored(session.attemptId, 1, opt(1, CORRECT[1]));
  check("a change after refresh continues from the stored revision", (await storedSelections(session.attemptId))[0].revision === 4);

  // Stale tab: a second tab with an older view cannot overwrite the newer stored choice.
  const stalePage = await context.newPage();
  await open(stalePage, `/student/past-papers/${session.attemptId}`);
  await ppCard(page, 3).getByRole("radio").nth(3).click();
  await waitStored(session.attemptId, 1, opt(1, "D"));
  await resetLog();
  await ppCard(stalePage, 3).getByRole("radio").nth(0).click();
  const staleLog = await waitFor(async () => (await rpcLog("student_learning_save_answer")).find((entry) => entry.end));
  await sleep(300);
  check("the stale tab's older revision is ignored by the server", staleLog?.result?.ignoredStale === true, JSON.stringify(staleLog?.result));
  check("the database keeps the newer choice", (await storedSelections(session.attemptId))[0].option_id === opt(1, "D"));
  check("the stale tab adopts the newer stored choice", (await ppCard(stalePage, 3).getByRole("radio").nth(3).getAttribute("aria-checked")) === "true");
  await stalePage.close();

  // Submission waits for a slow pending save and includes it.
  await resetLog();
  await faults([{ fn: "student_learning_save_answer", delayMs: 1500, times: 1 }]);
  await ppCard(page, 3).getByRole("radio").nth(letterIndex(CORRECT[1])).click();
  await page.getByRole("complementary").getByRole("button", { name: "Submit paper" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit paper" }).click();
  await page.waitForURL(/\/results$/, { timeout: 20000 });
  const submitLog = await shim("/__log");
  const lastSave = submitLog.filter((entry) => entry.name === "student_learning_save_answer").at(-1);
  const submitCall = submitLog.find((entry) => entry.name === "student_learning_submit");
  check("submit starts only after the pending save returned", lastSave && submitCall && submitCall.start >= lastSave.end, JSON.stringify([lastSave?.end, submitCall?.start]));
  const finalRow = await attemptRow(session.attemptId);
  check("the paper is submitted with the pending answer included", finalRow.status === "submitted" && (await storedSelections(session.attemptId))[0].option_id === opt(1, CORRECT[1]));
  const scored = (await (await db()).query("select objective_score from public.exam_attempts where id = $1", [session.attemptId])).rows[0];
  check("scoring counts all five correct answers", Number(scored.objective_score) === 5, JSON.stringify(scored));
  check("save responses never contain answer keys or explanations", answerBodies.length > 0 && answerBodies.every((body) => !secretPattern.test(body)), answerBodies.find((body) => secretPattern.test(body)));

  // Submission is refused while a save keeps failing, and works after Retry.
  session = await startPastPaper();
  await open(page, `/student/past-papers/${session.attemptId}`);
  await resetLog();
  await faults([{ fn: "student_learning_save_answer", mode: "error", times: 2 }]);
  await clickUntilAnswerRequest(page, ppCard(page, 3).getByRole("radio").nth(1));
  const failAlert = await waitFor(async () => ((await ppCard(page, 3).getByRole("alert").count()) > 0 ? ppCard(page, 3).getByRole("alert").textContent() : null));
  await page.getByRole("complementary").getByRole("button", { name: "Submit paper" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit paper" }).click();
  const blocked = await waitFor(async () => {
    const text = await page.getByRole("complementary").getByRole("alert").textContent().catch(() => "");
    return text.includes("has not been saved") ? text : null;
  });
  check("submit is refused while an answer is unsaved", Boolean(failAlert) && Boolean(blocked) && (await attemptRow(session.attemptId)).status === "in_progress", JSON.stringify({ failAlert, blocked }));
  await ppCard(page, 3).getByRole("button", { name: "Retry" }).click();
  await waitStored(session.attemptId, 1, opt(1, "B"));
  await page.getByRole("complementary").getByRole("button", { name: "Submit paper" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Submit paper" }).click();
  await page.waitForURL(/\/results$/, { timeout: 20000 });
  check("after Retry the paper submits", (await attemptRow(session.attemptId)).status === "submitted");

  // Expiry: an answer chosen before the deadline but reaching the server after it is not accepted.
  session = await startPastPaper();
  await (await db()).query("update public.exam_attempts set expires_at = clock_timestamp() + interval '6 seconds' where id = $1", [session.attemptId]);
  await open(page, `/student/past-papers/${session.attemptId}`);
  await resetLog();
  await faults([{ fn: "student_learning_save_answer", delayMs: 7000, times: 1 }]);
  await ppCard(page, 3).getByRole("radio").nth(1).click();
  const disabledAtExpiry = await waitFor(async () => (await page.getByRole("radio").first().isDisabled().catch(() => false)) || page.url().endsWith("/results"), 9000, 100);
  check("selection is disabled when the local timer reaches zero", Boolean(disabledAtExpiry));
  await page.waitForURL(/\/results$/, { timeout: 20000 });
  await waitFor(async () => (await rpcLog("student_learning_save_answer")).some((entry) => entry.end), 10000);
  const expired = await attemptRow(session.attemptId);
  const lateSave = (await rpcLog("student_learning_save_answer")).at(-1);
  check("the attempt is closed by the server deadline", expired.status === "auto_submitted" && expired.submission_reason === "time_expired", JSON.stringify(expired));
  check("the late answer is not stored", (await storedSelections(session.attemptId))[0].option_id === null);
  check("the late save was answered with closed", lateSave?.result?.closed === true, JSON.stringify(lateSave?.result));

  await context.close();
}

async function mobileScenarios(browser) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await context.addCookies([sessionCookie()]);
  const page = await context.newPage();
  const session = await startPastPaper();
  await open(page, `/student/past-papers/${session.attemptId}`);
  const visible = async () =>
    page.locator("main > section h2").evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).map((node) => node.textContent));
  check("mobile shows one question at a time", JSON.stringify(await visible()) === JSON.stringify([`Question 1 of ${TOTAL}`]), JSON.stringify(await visible()));
  check("mobile shows the original paper number separately", (await page.getByText("Original number 3", { exact: true }).count()) === 1);
  check("mobile shows one visible watermark", (await page.locator('[data-testid="exam-watermark"]').evaluateAll((nodes) => nodes.filter((node) => node.getClientRects().length > 0).length)) === 1);
  const pairedOnMobile = await page.evaluate(() => window.matchMedia("(min-width: 1024px)").matches);
  await pager(page, "Next").click();
  await sleep(200);
  check("mobile Next moves one question", !pairedOnMobile && JSON.stringify(await visible()) === JSON.stringify([`Question 2 of ${TOTAL}`]), JSON.stringify({ pairedOnMobile, visible: await visible() }));
  await ppNav(page, 3).click();
  await sleep(200);
  check(
    "mobile navigator opens and focuses the chosen question",
    JSON.stringify(await visible()) === JSON.stringify([`Question 4 of ${TOTAL}`]) && (await page.evaluate(() => document.activeElement?.textContent)) === `Question 4 of ${TOTAL}`,
    JSON.stringify({ visible: await visible(), focus: await page.evaluate(() => document.activeElement?.textContent) }),
  );
  check("mobile layout has no horizontal overflow", await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  await page.screenshot({ path: path.join(shots, "past-paper-390.png"), fullPage: false });
  await context.close();
}

async function instantMockScenarios(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([sessionCookie()]);
  const page = await context.newPage();
  const session = await startMock("instant");
  await open(page, `/student/mock/${session.attemptId}`);
  const mockCard = (n) => card(page, `Question ${n} of ${session.questions.length}`);
  await resetLog();
  await faults([{ fn: "student_mock_check_answer", delayMs: 1500, times: 2 }]);
  await mockCard(1).getByRole("radio").nth(0).click();
  await mockCard(2).getByRole("radio").nth(1).click();
  await sleep(300);
  check("instant Mock shows no correctness before the server responds", (await page.locator('main [data-tone]').count()) === 0 && (await mockCard(1).getByRole("radio").nth(0).getAttribute("data-state")) === "selected");
  check("instant Mock shows a per-question checking state", (await mockCard(1).getByRole("status").textContent()) === "Checking…");
  check("the checking question locks its options until the server answers", await mockCard(1).getByRole("radio").nth(1).isDisabled());
  check("navigation stays available while checking", await pager(page, "Next").isEnabled());
  await waitFor(async () => (await page.locator('main [data-tone="correct"], main [data-tone="incorrect"]').count()) === 2, 8000);
  const checksLog = await rpcLog("student_mock_check_answer");
  check("two questions check in parallel", checksLog.length === 2 && checksLog[1].start < checksLog[0].end);
  check("server-confirmed feedback appears on both checked questions", (await page.locator('main [data-tone="correct"], main [data-tone="incorrect"]').count()) === 2);
  check("checked answers are locked", await mockCard(1).getByRole("radio").nth(2).isDisabled());

  await pager(page, "Next").click();
  await resetLog();
  await mockCard(3).getByRole("radio").nth(0).focus();
  for (const key of ["ArrowDown", "ArrowUp", "ArrowRight", "Tab", "Shift+Tab"]) await page.keyboard.press(key);
  await sleep(600);
  check("keyboard movement does not submit an instant answer", (await rpcLog("student_mock_check_answer")).length === 0 && (await mockCard(3).getByRole("status").count()) === 0);
  await mockCard(3).getByRole("radio").nth(0).focus();
  await page.keyboard.press("Enter");
  check("explicit activation with Enter does check the answer", Boolean(await waitFor(async () => (await rpcLog("student_mock_check_answer")).length === 1, 5000)));
  await context.close();
}

async function endMockAndLearnScenarios(browser) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await context.addCookies([sessionCookie()]);
  const page = await context.newPage();

  const mock = await startMock("end", { untimed: false, durationMinutes: 30 });
  await open(page, `/student/mock/${mock.attemptId}`);
  const first = mock.questions[0].question.options[2].id;
  await resetLog();
  await clickUntilAnswerRequest(page, card(page, `Question 1 of ${mock.questions.length}`).getByRole("radio").nth(2));
  check("end-feedback Mock saves in the background", Boolean(await waitStored(mock.attemptId, 1, first)));
  check("end-feedback Mock shows no feedback", (await page.locator("main [data-tone]").count()) === 0);

  const learn = await startLearn();
  await open(page, `/student/practice/${learn.attemptId}`);
  const learnCard = (n) => card(page, `Question ${n} of ${learn.questions.length}`);
  await resetLog();
  await learnCard(1).getByRole("radio").nth(0).focus();
  for (const key of ["ArrowDown", "ArrowUp", "Tab"]) await page.keyboard.press(key);
  await learnCard(1).getByRole("radio").nth(1).click();
  await learnCard(2).getByRole("radio").nth(2).click();
  await sleep(400);
  check("Learn never checks on selection or keyboard movement", (await rpcLog("student_check_objective_answer")).length === 0 && (await page.getByTestId("practice-feedback").count()) === 0);
  await faults([{ fn: "student_check_objective_answer", delayMs: 1500, times: 2 }]);
  await learnCard(1).getByRole("button", { name: "Check answer" }).click();
  await learnCard(2).getByRole("button", { name: "Check answer" }).click();
  await sleep(300);
  check("Learn shows no correctness while the server is checking", (await page.getByTestId("practice-feedback").count()) === 0);
  check("finishing waits while answers are being checked", await page.getByRole("complementary").getByRole("button", { name: "Checking…" }).isDisabled());
  await waitFor(async () => (await page.getByTestId("practice-feedback").count()) === 2, 8000);
  const learnChecks = await rpcLog("student_check_objective_answer");
  check("Learn checks two questions in parallel", learnChecks.length === 2 && learnChecks[1].start < learnChecks[0].end);
  check("Learn shows server-confirmed feedback for both", (await page.getByTestId("practice-feedback").count()) === 2);
  await page.screenshot({ path: path.join(shots, "learn-1280.png") });
  await context.close();
}

async function endpointGuards() {
  const session = await startPastPaper();
  const question = session.questions[0];
  const body = { kind: "past_paper", operation: "save", attemptId: session.attemptId, attemptQuestionId: question.attemptQuestionId, selectedOptionId: question.question.options[0].id, selectionRevision: 1 };
  const cookie = sessionCookie();
  const headers = { "content-type": "application/json", origin: BASE, cookie: `${cookie.name}=${cookie.value}` };
  const post = async (overrides = {}, payload = body) => {
    const response = await fetch(`${BASE}/api/student/objective-answer`, { method: "POST", headers: { ...headers, ...overrides }, body: typeof payload === "string" ? payload : JSON.stringify(payload) });
    return { status: response.status, json: await response.json().catch(() => null), cache: response.headers.get("cache-control") };
  };
  const noCookie = await post({ cookie: "" });
  check("endpoint rejects requests without a session", noCookie.status === 401);
  check("endpoint rejects cross-site requests", (await post({ origin: "https://evil.example" })).status === 403);
  check("endpoint rejects non-JSON bodies", (await post({ "content-type": "text/plain" })).status === 415);
  check("endpoint rejects checks on Past Papers", (await post({}, { ...body, operation: "check" })).status === 400);
  const foreign = await post({}, { ...body, attemptId: "00000000-0000-4000-8000-000000000000" });
  check("the RPC still rejects attempts the student does not own", foreign.status === 200 && foreign.json?.status === "error", JSON.stringify(foreign.json));
  const okSave = await post();
  check("a valid save succeeds and is not cacheable", okSave.json?.status === "ok" && okSave.cache?.includes("no-store"), JSON.stringify(okSave));
  const stale = await post({}, { ...body, selectedOptionId: question.question.options[1].id, selectionRevision: 1 });
  check("a stale revision via the endpoint is ignored", stale.json?.ignoredStale === true && stale.json?.selection?.optionId === question.question.options[0].id, JSON.stringify(stale.json));
  await (await db()).query("update public.subscriptions set expires_at = now() - interval '1 minute', starts_at = now() - interval '2 days' where student_id = $1", [ID.student]);
  const unentitled = await post({}, { ...body, selectionRevision: 2 });
  await (await db()).query("update public.subscriptions set starts_at = now() - interval '1 day', expires_at = now() + interval '365 days' where student_id = $1", [ID.student]);
  check("the RPC still enforces entitlement", unentitled.json?.status === "error" && unentitled.json?.code === "not_entitled", JSON.stringify(unentitled.json));
}

await resetLog();
const { browser } = await openBrowser();
try {
  await endpointGuards();
  await pastPaperScenarios(browser);
  await mobileScenarios(browser);
  await instantMockScenarios(browser);
  await endMockAndLearnScenarios(browser);
} finally {
  await shim("/__control", { faults: [] });
  await browser.close();
  await closeDb();
}
const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
fs.writeFileSync(path.join(__dirname, "artifacts", "run-results.json"), JSON.stringify(results, null, 2));
process.exit(failed.length ? 1 : 0);
