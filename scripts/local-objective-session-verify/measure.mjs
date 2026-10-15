/**
 * Measures answer-save, check and navigation timings on the real student session pages, against the persistent isolated
 * database through the local Supabase shim. Works on the single-question and the paired layout.
 *
 *   node scripts/local-objective-session-verify/measure.mjs <label>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { CORRECT, opt, PAPER_QUESTIONS } from "./fixture.mjs";
import { BASE, closeDb, openBrowser, shim, sleep, startLearn, startMock, startPastPaper, storedSelections } from "./lib.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const label = process.argv[2] ?? "run";
const results = { label, latencyMs: null, measuredAt: new Date().toISOString() };

function countKinds(entries) {
  const out = {};
  for (const entry of entries) {
    const key = entry.kind === "rpc" || entry.kind === "table" ? `${entry.kind}:${entry.name}` : entry.kind;
    out[key] = (out[key] ?? 0) + 1;
  }
  return out;
}

/** Browser-side timing of the answer requests (route handler fetches, or Server Action POSTs to the page). */
async function answerRequestTimings(page) {
  return page.evaluate(() => {
    const clickAt = window.__clickAt ?? 0;
    return {
      feedbackAfterClickMs: window.__feedbackAt ? Math.round(window.__feedbackAt - clickAt) : null,
      requests: performance
        .getEntriesByType("resource")
        .filter((entry) => entry.name.includes("/api/student/objective-answer") || entry.initiatorType === "fetch")
        .map((entry) => ({
          path: new URL(entry.name).pathname,
          startAfterClickMs: Math.round(entry.startTime - clickAt),
          endAfterClickMs: Math.round(entry.responseEnd - clickAt),
          ms: Math.round(entry.duration),
        })),
    };
  });
}

/** Records the browser time of the next click and of the first server-confirmed feedback panel. */
async function watchFeedback(page) {
  await page.evaluate(() => {
    window.__clickAt = undefined;
    window.__feedbackAt = undefined;
    performance.clearResourceTimings();
    document.addEventListener("click", () => (window.__clickAt ??= performance.now()), { capture: true, once: true });
    const observer = new MutationObserver(() => {
      if (document.querySelector('[data-testid="practice-feedback"], main [data-tone="correct"], main [data-tone="incorrect"]')) {
        window.__feedbackAt = performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  });
}

async function logSince(t0) {
  return (await shim("/__log")).filter((entry) => entry.start >= t0);
}

async function waitFor(predicate, timeoutMs = 15000, stepMs = 15) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await predicate();
    if (value) return value;
    await sleep(stepMs);
  }
  throw new Error("timed out waiting");
}

async function waitForRpc(t0, name, count = 1) {
  return waitFor(async () => {
    const done = (await logSince(t0)).filter((entry) => entry.kind === "rpc" && entry.name === name && entry.end);
    return done.length >= count ? done : null;
  });
}

async function ready(page, url) {
  await page.goto(`${BASE}${url}`, { waitUntil: "networkidle" });
  try {
    await page.getByRole("radiogroup").first().waitFor({ timeout: 20000 });
  } catch (error) {
    console.log((await page.locator("body").innerText()).slice(0, 800));
    throw error;
  }
}

const navButton = (page, index) =>
  page.getByRole("navigation", { name: /^(Questions|Mock question navigation|Question navigator)$/ }).getByRole("button").nth(index);

async function measurePastPaper(page) {
  const session = await startPastPaper();
  await ready(page, `/student/past-papers/${session.attemptId}`);
  const group = (source) => page.getByRole("radiogroup", { name: `Question ${source}`, exact: true });

  // Single selection on the second question: selected state, how long the question stays blocked, and persistence.
  await navButton(page, 1).click();
  const [n2, src2] = PAPER_QUESTIONS[1];
  await page.waitForTimeout(400);
  const t0 = Date.now();
  await group(src2).getByRole("radio").nth(0).click();
  await group(src2).getByRole("radio").nth(0).and(page.locator('[aria-checked="true"]')).waitFor();
  const selectedMs = Date.now() - t0;
  await group(src2).getByRole("radio").nth(2).click({ trial: true });
  const blockedMs = Date.now() - t0;
  const [save] = await waitForRpc(t0, "student_learning_save_answer");
  await sleep(600);
  const singleLog = await logSince(t0);
  results.pastPaperSingle = { selectedMs, blockedUntilChangeableMs: blockedMs, persistedMs: save.end - t0, calls: countKinds(singleLog) };

  // Change the same answer twice quickly: the last click must win.
  const t1 = Date.now();
  await group(src2).getByRole("radio").nth(1).click();
  await group(src2).getByRole("radio").nth(3).click();
  const secondClickMs = Date.now() - t1;
  await waitForRpc(t1, "student_learning_save_answer", 1);
  await sleep(1500);
  const afterChange = await storedSelections(session.attemptId);
  results.pastPaperSameQuestionChange = {
    secondClickAvailableAfterMs: secondClickMs,
    storedLast: afterChange[1].option_id === opt(n2, "D"),
  };

  // Answer every question in order as fast as the page allows, then wait until all are stored.
  const t2 = Date.now();
  for (const [index, [n, source]] of PAPER_QUESTIONS.entries()) {
    await navButton(page, index).click();
    await group(source).getByRole("radio").nth(["A", "B", "C", "D"].indexOf(CORRECT[n])).click();
  }
  const interactionMs = Date.now() - t2;
  const expected = PAPER_QUESTIONS.map(([n]) => opt(n, CORRECT[n]));
  await waitFor(async () => {
    const rows = await storedSelections(session.attemptId);
    return rows.every((row, index) => row.option_id === expected[index]);
  }, 30000, 50);
  const allStoredMs = Date.now() - t2;
  results.pastPaperFiveAnswers = { interactionMs, allStoredMs, calls: countKinds(await logSince(t2)) };
}

async function measureInstantMock(page) {
  const session = await startMock("instant");
  await ready(page, `/student/mock/${session.attemptId}`);
  const group = page.getByRole("radiogroup").first();
  await page.waitForTimeout(400);
  await watchFeedback(page);
  const t0 = Date.now();
  await group.getByRole("radio").nth(0).click();
  await page.locator('main [data-tone="correct"], main [data-tone="incorrect"]').first().waitFor();
  const feedbackMs = Date.now() - t0;
  await sleep(600);
  results.instantMockCheck = { feedbackVisibleMs: feedbackMs, calls: countKinds(await logSince(t0)), browser: await answerRequestTimings(page) };
}

async function measureLearn(page) {
  const session = await startLearn();
  await ready(page, `/student/practice/${session.attemptId}`);
  const group = page.getByRole("radiogroup").first();
  await page.waitForTimeout(400);
  await group.getByRole("radio").nth(0).click();
  await watchFeedback(page);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Check answer" }).first().click();
  await page.getByTestId("practice-feedback").first().waitFor();
  const feedbackMs = Date.now() - t0;
  await sleep(600);
  results.learnCheck = { feedbackVisibleMs: feedbackMs, calls: countKinds(await logSince(t0)), browser: await answerRequestTimings(page) };
}

const control = await shim("/__control", { resetLog: true, faults: [] });
results.latencyMs = control.latencyMs;
const { browser, page, consoleErrors } = await openBrowser();
try {
  await measurePastPaper(page);
  await measureInstantMock(page);
  await measureLearn(page);
} finally {
  await browser.close();
  await closeDb();
}
results.consoleErrors = consoleErrors.filter((text) => !text.includes("Download the React DevTools"));
fs.mkdirSync(path.join(__dirname, "artifacts"), { recursive: true });
fs.writeFileSync(path.join(__dirname, "artifacts", `measure-${label}.json`), JSON.stringify(results, null, 2));
console.log(JSON.stringify(results, null, 2));
