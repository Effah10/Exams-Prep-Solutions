// Browser checks for the question bank / editor fixture (/dev/admin-content/questions). No database involved.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-questions");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const Q = "/dev/admin-content/questions";
const MATHS = "22222222-2222-4222-8222-222222222222";
const ENGLISH = "11111111-1111-4111-8111-111111111111";
const ALGEBRA = "f2000000-0000-4000-8000-000000000005";
const qid = (n) => `f3000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const results = [];

function check(name, ok, detail = "") {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
}

async function go(page, path) {
  await page.goto(`${base}${path}`, { waitUntil: "networkidle", timeout: 120000 });
  await page.waitForTimeout(200);
}

async function shot(page, name) {
  await page.screenshot({ path: join(outDir, name), fullPage: true });
}

const layout = (page) =>
  page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    return {
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      smallTargets: [...document.querySelectorAll("main a, main button, main input:not([type=radio]):not([type=checkbox]), main select, main summary")]
        .filter(visible)
        .filter((el) => el.type !== "hidden")
        .map((el) => ({ h: Math.round(el.getBoundingClientRect().height), t: (el.textContent || el.name || el.id || "").trim().slice(0, 30) }))
        .filter((x) => x.h < 24),
    };
  });

async function assertLayout(page, label) {
  const l = await layout(page);
  check(`${label}: no horizontal overflow`, !l.overflowX);
  check(`${label}: no tiny targets`, l.smallTargets.length === 0, JSON.stringify(l.smallTargets));
}

const rows = (page) => page.locator("main table tbody tr");
const alertText = (page) => page.locator("main [role=alert]").first().innerText();

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();

  // ---------------------------------------------------------------- Bank
  await go(p, `${Q}?as=super&reset=1`);
  await go(p, `${Q}?as=super`);
  await assertLayout(p, "bank desktop");
  check("bank shows 20 rows on page 1", (await rows(p).count()) === 20, String(await rows(p).count()));
  check("result line shows 1–20 of 43", /1–20 of 43 questions/.test(await p.locator("main [role=status]").first().innerText()));
  check("pagination shows page 1 of 3", (await p.getByText("Page 1 of 3").count()) === 1);
  const firstRow = await rows(p).first().innerText();
  check("row shows preview, subject/topic, type and status", /Mathematics/.test(firstRow) && /Algebraic processes/.test(firstRow) && /Objective/.test(firstRow) && /Published/.test(firstRow), firstRow);
  check("preview renders maths notation (no raw \\( markers)", !(await p.locator("main table").innerText()).includes("\\("));
  await shot(p, "bank-desktop.png");

  await p.getByRole("link", { name: "Next" }).click();
  await p.waitForURL(/page=2/);
  await p.waitForLoadState("networkidle");
  check("next page loads page 2", (await p.getByText("Page 2 of 3").count()) === 1 && (await rows(p).count()) === 20);
  await go(p, `${Q}?as=super&page=99`);
  check("page past the end falls back to last page", (await p.getByText("Page 3 of 3").count()) === 1 && (await rows(p).count()) === 3);

  // Filters
  await go(p, `${Q}?as=super`);
  check("topic filter disabled until subject chosen", await p.locator("#bank-topic").isDisabled());
  const pick = async (id, label) => {
    await p.click(`#${id}`);
    await p.getByRole("option", { name: label, exact: false }).first().click();
  };
  await p.click("#bank-subject");
  check("subject dropdown opens a listbox", (await p.locator("[role=listbox]").count()) === 1 && (await p.getAttribute("#bank-subject", "aria-expanded")) === "true");
  check("current choice is marked selected", (await p.locator("[role=option][aria-selected=true]").innerText()).includes("All subjects"));
  await shot(p, "filter-dropdown-open.png");
  await p.keyboard.press("Escape");
  check("Escape closes and returns focus", (await p.locator("[role=listbox]").count()) === 0 && (await p.evaluate(() => document.activeElement?.id)) === "bank-subject");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("ArrowDown");
  await p.keyboard.press("Enter");
  check("keyboard selects Mathematics", (await p.innerText("#bank-subject")).includes("Mathematics"));
  await p.click("#bank-type");
  await p.mouse.click(5, 5);
  check("clicking outside closes the list", (await p.locator("[role=listbox]").count()) === 0);
  await p.click("#bank-topic");
  const topicOpts = await p.locator("[role=option]").allInnerTexts();
  check("topic filter lists only maths topics", topicOpts.length === 5 && topicOpts.some((o) => o.includes("Algebraic")) && !topicOpts.some((o) => o.includes("Comprehension")), topicOpts.join("|"));
  check("inactive topic tagged", topicOpts.some((o) => o.includes("Statistics") && o.includes("Inactive")));
  await shot(p, "filter-topic-open.png");
  await p.getByRole("option", { name: "Algebraic processes" }).click();
  await pick("bank-type", "Theory");
  await p.click("main form[role=search] button[type=submit]");
  await p.waitForURL(/type=theory/);
  await p.waitForLoadState("networkidle");
  check("subject+topic+type filter finds the algebra theory question", (await rows(p).count()) === 1 && (await rows(p).first().innerText()).includes("Factorise"));
  check("theory row shows total marks", (await rows(p).first().innerText()).includes("4 marks"));
  await shot(p, "bank-filtered.png");

  await go(p, `${Q}?as=super&status=archived`);
  check("status filter: archived only", (await rows(p).count()) === 1 && (await rows(p).first().innerText()).includes("Archived"));
  await go(p, `${Q}?as=super&q=standard%20form`);
  check("search finds question text", (await rows(p).count()) === 1);
  await go(p, `${Q}?as=super&q=100%25`);
  check("search treats % literally", (await p.getByText("No questions match these filters").count()) === 1);
  await go(p, `${Q}?as=super&topic=${ALGEBRA}`);
  check("topic without subject is ignored", (await rows(p).count()) === 20);
  await go(p, `${Q}?as=super&q=zzz`);
  check("no-match state with clear action", (await p.getByText("No questions match these filters").count()) === 1);
  await shot(p, "bank-no-match.png");

  // Filters preserved through the editor
  await go(p, `${Q}?as=super&subject=${MATHS}&status=draft`);
  const draftCount = await rows(p).count();
  check("maths drafts filter", draftCount === 9, String(draftCount));
  await rows(p).first().locator("a").first().click();
  await p.waitForURL(/questions\/f3/);
  await p.waitForLoadState("networkidle");
  check("editor link carries the bank filters", decodeURIComponent(p.url()).includes(`subject=${MATHS}`));
  await p.getByRole("link", { name: "Question bank" }).first().click();
  await p.waitForURL(/questions\?/);
  await p.waitForLoadState("networkidle");
  check("back link restores filters", p.url().includes(`subject=${MATHS}`) && p.url().includes("status=draft") && (await rows(p).count()) === draftCount);

  // ---------------------------------------------------------------- New objective question
  await go(p, `${Q}?as=super&subject=${MATHS}&topic=${ALGEBRA}`);
  await p.getByRole("link", { name: "New objective question" }).click();
  await p.waitForURL(/questions\/new/);
  await p.waitForLoadState("networkidle");
  const hidden = (name) => p.inputValue(`main input[type=hidden][name=${name}]`);
  const choose = async (id, label) => {
    await p.click(`#${id}`);
    await p.getByRole("option", { name: label }).first().click();
  };
  const topicChoices = async () => {
    await p.click("#topicId");
    const opts = await p.locator("[role=listbox] [role=option]").allInnerTexts();
    await p.keyboard.press("Escape");
    return opts;
  };
  check("new question preselects subject and topic from filters", (await hidden("subjectId")) === MATHS && (await hidden("topicId")) === ALGEBRA);
  check("objective type selected", await p.locator("input[name=questionType][value=objective]").isChecked());
  check("editor subject/topic use the shared dropdown", (await p.getAttribute("#subjectId", "aria-haspopup")) === "listbox" && (await p.getAttribute("#topicId", "aria-haspopup")) === "listbox");
  await assertLayout(p, "new objective desktop");
  const editorTopics = (await topicChoices()).filter((o) => o.trim());
  check("editor topics restricted to selected subject", editorTopics.length >= 5 && !editorTopics.some((o) => o.includes("Comprehension")), editorTopics.join("|"));
  await choose("subjectId", "English Language");
  check("changing subject clears a topic from another subject", (await hidden("topicId")) === "");
  check("topics switch to the new subject", (await topicChoices()).some((o) => o.includes("Comprehension")));
  await choose("subjectId", "Mathematics");
  await choose("topicId", "Algebraic processes");
  check("topic chosen via dropdown", (await hidden("topicId")) === ALGEBRA);

  // Draft validation
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.locator("main [role=alert]").first().waitFor();
  check("empty draft shows error summary", (await alertText(p)).includes("Some fields need attention"));
  check("error summary receives focus", await p.evaluate(() => document.activeElement?.getAttribute("role") === "alert"));
  check("question text flagged", (await p.getAttribute("#questionText", "aria-invalid")) === "true");
  check("options minimum reported", (await p.getByText("Add at least two options.").count()) >= 1);
  await shot(p, "new-objective-errors.png");

  const qText = "If \\(3x - 4 = 11\\), find \\(x\\).\n\n- Show your working\n- Give the answer as a whole number";
  await p.fill("#questionText", qText);
  await p.fill("#option-0", "5");
  await p.fill("#option-1", "\\(\\frac{7}{3}\\)");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.getByText("Mark one filled option as the correct answer.").first().waitFor();
  check("draft requires a correct answer", true);

  await p.check("#correct-0");
  await p.getByRole("button", { name: "Publish" }).click();
  await p.locator("#explanation-error").waitFor();
  check("publish requires explanation", (await p.locator("#explanation-error").innerText()).includes("explanation"));
  check("publish requires blank options to be filled or removed", (await p.locator("#option-2-error").count()) === 1 && (await p.locator("#option-3-error").count()) === 1);
  check("entered content kept after validation errors", (await p.inputValue("#questionText")) === qText && (await p.inputValue("#option-1")) === "\\(\\frac{7}{3}\\)" && (await p.isChecked("#correct-0")));
  await shot(p, "new-objective-publish-errors.png");

  await p.getByRole("button", { name: "Remove option D" }).click();
  await p.getByRole("button", { name: "Remove option C" }).click();
  await p.fill("#option-1", "5");
  await p.fill("#explanation", "Add 4 to both sides: \\(3x = 15\\), so \\(x = 5\\).");
  await p.getByRole("button", { name: "Publish" }).click();
  await p.getByText("This option repeats an earlier one.").first().waitFor();
  check("duplicate options rejected", true);
  await p.fill("#option-1", "\\(\\frac{7}{3}\\)");

  const preview = p.locator("aside");
  check("student preview renders fraction", (await preview.locator("[class*=frac]").count()) >= 1);
  check("student preview renders list", (await preview.locator("ul li", { hasText: "Show your working" }).count()) === 1);
  check("student preview marks correct answer", (await preview.getByText("Correct answer").count()) >= 1);
  await p.uncheck("aside input[type=checkbox]");
  check("hiding answers removes correct flag and explanation", (await preview.getByText("Correct answer").count()) === 0 && (await preview.getByText("Add 4 to both sides").count()) === 0);
  await p.check("aside input[type=checkbox]");
  check("unsaved state shown in action bar", (await p.getByText("Unsaved changes").count()) >= 1);
  await shot(p, "new-objective-filled.png");

  const publish = p.getByRole("button", { name: "Publish" });
  await publish.click();
  await p.waitForTimeout(150);
  check("buttons disabled while publishing", await p.locator("main button[name=intent][value=publish]").isDisabled());
  check("publishing label shown", (await p.locator("main button[name=intent][value=publish]").innerText()).includes("Publishing"));
  await p.locator("main button[name=intent][value=publish]").click({ force: true, timeout: 800 }).catch(() => {});
  await p.waitForURL(/notice=questionPublished/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("publish redirects with notice", (await p.getByText("Question published. Students can now see it.").count()) === 1);
  check("published editor offers Save live changes, not Save draft", (await p.getByRole("button", { name: "Save live changes" }).count()) === 1 && (await p.getByRole("button", { name: "Save draft" }).count()) === 0);
  check("type locked after creation", await p.locator("input[type=radio][value=objective]").isDisabled());
  check("detail keeps the return filters", decodeURIComponent(p.url()).includes(`topic=${ALGEBRA}`));
  await shot(p, "objective-published.png");

  await go(p, `${Q}?as=super&q=find`);
  check("double submit created one question", (await rows(p).filter({ hasText: "3x − 4 = 11" }).count()) + (await rows(p).filter({ hasText: "3x - 4 = 11" }).count()) === 1);

  // ---------------------------------------------------------------- New theory question
  await go(p, `${Q}/new?as=super&type=theory&subject=${MATHS}&topic=${ALGEBRA}`);
  check("theory editor shows model answer and marking points", (await p.locator("#modelAnswer").count()) === 1 && (await p.locator("#pointText-0").count()) === 1 && (await p.locator("#option-0").count()) === 0);
  await p.fill("#questionText", "Expand and simplify \\((x + 3)^2\\).");
  await p.fill("#pointText-0", "Correct expansion");
  await p.fill("#pointMarks-0", "abc");
  await p.getByRole("button", { name: "Add marking point" }).click();
  await p.fill("#pointText-1", "Collects like terms");
  await p.fill("#pointMarks-1", "1.5");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.locator("#pointMarks-0-error").waitFor();
  check("invalid marks rejected", (await p.locator("#pointMarks-0-error").innerText()).includes("between 0.5 and 50"));
  await p.fill("#pointMarks-0", "2");
  check("live total marks", (await p.getByText("Total: 3.5 marks").count()) >= 1);
  await p.getByRole("button", { name: "Publish" }).click();
  await p.locator("#modelAnswer-error").waitFor();
  check("publish requires model answer", true);
  check("theory content kept after error", (await p.inputValue("#pointText-1")) === "Collects like terms" && (await p.inputValue("#pointMarks-0")) === "2");
  await shot(p, "new-theory-errors.png");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.waitForURL(/notice=questionCreated/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("theory saved as draft without model answer", (await p.getByText("Draft saved. Students won't see it").count()) === 1);
  check("marking points persisted", (await p.inputValue("#pointMarks-1")) === "1.5");
  await shot(p, "theory-draft-saved.png");

  // Unsaved changes warning
  await p.fill("#questionText", "Expand and simplify \\((x + 4)^2\\).");
  let dialogSeen = "";
  p.once("dialog", async (dialog) => {
    dialogSeen = dialog.message();
    await dialog.dismiss();
  });
  await p.getByRole("link", { name: "Cancel" }).click();
  await p.waitForTimeout(400);
  check("unsaved changes warning on leaving", dialogSeen.includes("unsaved changes"), dialogSeen);
  check("dismissing the warning keeps the editor and content", p.url().includes("/questions/f") || p.url().includes("/questions/") && (await p.inputValue("#questionText")).includes("x + 4"));

  // ---------------------------------------------------------------- Save and add another
  const stamp = Date.now().toString(36);
  await go(p, `${Q}/new?as=super&type=objective&subject=${MATHS}&topic=${ALGEBRA}`);
  await p.fill("#year", "2021");
  await p.fill("#source", "WAEC");
  await p.getByLabel("Add another after saving").check();
  check("add-another relabels the buttons", (await p.getByRole("button", { name: "Save draft and add another" }).count()) === 1 && (await p.getByRole("button", { name: "Publish and add another" }).count()) === 1);
  await p.fill("#questionText", `Another ${stamp} first`);
  await p.fill("#option-0", "1");
  await p.fill("#option-1", "2");
  await p.check("#correct-0");
  await p.getByRole("button", { name: "Save draft and add another" }).click();
  await p.locator("[data-testid=saved-another]").waitFor({ timeout: 20000 });
  check("add-another stays on the new page", p.url().includes("/questions/new"));
  check("saved banner receives focus", await p.evaluate(() => document.activeElement?.getAttribute("data-testid") === "saved-another"));
  check("add-another clears the question content", (await p.inputValue("#questionText")) === "" && (await p.inputValue("#option-0")) === "" && !(await p.isChecked("#correct-0")));
  check("add-another keeps subject, topic, type, year and source",
    (await hidden("subjectId")) === MATHS && (await hidden("topicId")) === ALGEBRA && (await p.locator("input[name=questionType][value=objective]").isChecked()) && (await p.inputValue("#year")) === "2021" && (await p.inputValue("#source")) === "WAEC");
  check("add-another keeps the toggle on", await p.getByLabel("Add another after saving").isChecked());
  const savedHref = await p.locator("[data-testid=saved-another] a").getAttribute("href");
  check("saved banner links to the saved question", Boolean(savedHref) && !savedHref.includes("__question_id__") && /\/questions\/[0-9a-f-]{36}/.test(savedHref), savedHref);
  await shot(p, "add-another-saved.png");
  await p.getByRole("button", { name: "Save draft and add another" }).click();
  await p.locator("main [role=alert]").first().waitFor();
  check("empty follow-up shows validation, nothing saved", (await alertText(p)).includes("Some fields need attention"));
  await go(p, `${Q}?as=super&q=${stamp}`);
  check("add-another saved exactly one question", (await rows(p).count()) === 1 && (await rows(p).first().innerText()).includes("Draft"));

  // ---------------------------------------------------------------- Add multiple questions
  await go(p, `${Q}?as=super&subject=${MATHS}&topic=${ALGEBRA}`);
  await p.getByRole("link", { name: "Add multiple questions" }).first().click();
  await p.waitForURL(/questions\/batch/);
  await p.waitForLoadState("networkidle");
  check("batch keeps subject and topic from the bank", (await hidden("subjectId")) === MATHS && (await hidden("topicId")) === ALGEBRA);
  await assertLayout(p, "batch desktop");
  const entryButton = (n) => p.locator("main nav ol li").nth(n - 1).locator("button").filter({ hasText: String(n) }).first();
  const entryState = (n) => p.locator("main nav ol li").nth(n - 1).innerText();
  const fillObjective = async (text, { correct = true, publishReady = false } = {}) => {
    await p.fill("#questionText", text);
    if (!correct) return;
    await p.fill("#option-0", "yes");
    await p.fill("#option-1", "no");
    await p.check("#correct-0");
    if (publishReady) {
      await p.getByRole("button", { name: "Remove option D" }).click();
      await p.getByRole("button", { name: "Remove option C" }).click();
      await p.fill("#explanation", "Because.");
    }
  };
  const batchText = (n) => `Batch ${stamp} entry ${n}${n === 2 ? " [lose-response]" : ""}`;
  await fillObjective(batchText(1), { publishReady: true });
  await p.getByRole("button", { name: "Add entry" }).click();
  await fillObjective(batchText(2));
  await p.getByRole("button", { name: "Add entry" }).click();
  await fillObjective(batchText(3), { correct: false });
  await p.getByRole("button", { name: "Add entry" }).click();
  await fillObjective(batchText(4), { publishReady: true });
  check("entry states: ready, draft only, needs details, ready",
    (await entryState(1)).includes("Ready to publish") && (await entryState(2)).includes("Draft only") && (await entryState(3)).includes("Needs details") && (await entryState(4)).includes("Ready to publish"));
  check("only publish-ready entries can be ticked", !(await p.getByLabel("Select entry 1 for publishing").isDisabled()) && (await p.getByLabel("Select entry 2 for publishing").isDisabled()) && (await p.getByLabel("Select entry 3 for publishing").isDisabled()));
  check("draft button counts savable entries", (await p.getByRole("button", { name: "Save 3 drafts" }).count()) === 1);
  check("publish disabled until an entry is ticked", await p.getByRole("button", { name: "Publish selected" }).isDisabled());
  await shot(p, "batch-filled.png");

  await p.getByRole("button", { name: "Save 3 drafts" }).click();
  await p.locator("[data-testid=batch-summary]").waitFor({ timeout: 30000 });
  let summaryText = await p.locator("[data-testid=batch-summary]").innerText();
  check("batch summary reports saved, failed and skipped entries", summaryText.includes("2 entries saved as drafts") && summaryText.includes("Entry 2 was not saved") && summaryText.includes("Entry 3 was skipped"), summaryText);
  check("summary receives focus", await p.evaluate(() => document.activeElement?.getAttribute("data-testid") === "batch-summary"));
  check("shared details lock after the first save", (await p.getByText("fixed once the first entry is saved").count()) === 1 && (await p.locator("#subjectId").count()) === 0);
  check("failed entry marked Not saved", (await entryState(2)).includes("Not saved"));
  await entryButton(2).click();
  check("failed entry keeps its content", (await p.inputValue("#questionText")) === batchText(2));
  await shot(p, "batch-partial.png");

  await p.getByRole("button", { name: "Save 1 draft" }).click();
  await p.waitForFunction(() => document.querySelector("[data-testid=batch-summary]")?.textContent?.includes("1 entry saved as a draft"), null, { timeout: 30000 });
  check("retry saves only the failed entry", (await entryState(2)).includes("Saved as draft") && (await entryState(1)).includes("Saved as draft"));

  await p.getByLabel("Select entry 1 for publishing").check();
  check("publish counts ticked entries only", (await p.getByRole("button", { name: "Publish 1 selected" }).count()) === 1);
  await p.getByRole("button", { name: "Publish 1 selected" }).click();
  await p.waitForFunction(() => document.querySelector("[data-testid=batch-summary]")?.textContent?.includes("1 entry published"), null, { timeout: 30000 });
  check("ticked entry published, others stay drafts", (await entryState(1)).includes("Published") && (await entryState(4)).includes("Saved as draft"));
  await shot(p, "batch-published.png");

  await go(p, `${Q}?as=super&q=${encodeURIComponent(`Batch ${stamp}`)}`);
  const batchRows = await rows(p).allInnerTexts();
  check("batch stored three questions with no duplicate after the lost response", batchRows.length === 3 && batchRows.filter((r) => r.includes("entry 2")).length === 1, batchRows.join(" || "));
  check("only the ticked entry is published", batchRows.filter((r) => r.includes("Published")).length === 1 && batchRows.find((r) => r.includes("entry 1"))?.includes("Published"));

  await go(p, `${Q}/batch?as=client&subject=${MATHS}&topic=${ALGEBRA}`);
  check("client batch: no publish controls", (await p.getByRole("button", { name: /Publish/ }).count()) === 0 && (await p.locator("main nav ol input[type=checkbox]").count()) === 0);
  await go(p, `${Q}/batch?as=viewer`);
  check("viewer blocked from batch", (await p.locator("#questionText").count()) === 0);
  await go(p, `${Q}?as=viewer`);
  check("viewer has no batch link", (await p.getByRole("link", { name: "Add multiple questions" }).count()) === 0);

  // ---------------------------------------------------------------- Topic form layout
  await go(p, `/dev/admin-content/topics/new?as=super`);
  check("topic form groups fields", (await p.getByText("Topic information", { exact: true }).count()) === 1 && (await p.getByText("Organisation", { exact: true }).count()) === 1);
  const [subjBox, nameBox] = [await p.locator("#subjectId").boundingBox(), await p.locator("#name").boundingBox()];
  check("topic form pairs fields on desktop", subjBox && nameBox && Math.abs(subjBox.y - nameBox.y) < 4 && nameBox.x > subjBox.x);
  await shot(p, "topic-form-desktop.png");

  // ---------------------------------------------------------------- Status changes (super)
  await go(p, `${Q}/${qid(2)}?as=super`);
  check("published theory shows Unpublish and Archive", (await p.getByRole("button", { name: "Unpublish" }).count()) === 1 && (await p.getByRole("button", { name: "Archive" }).count()) === 1);
  await p.getByRole("button", { name: "Unpublish" }).click();
  check("unpublish asks for confirmation", (await p.getByText("Move this question back to drafts?").count()) === 1);
  await shot(p, "unpublish-confirm.png");
  await p.getByRole("button", { name: "Yes, unpublish" }).click();
  await p.waitForURL(/notice=questionUnpublished/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("unpublished to draft", (await p.getByText("Question unpublished").count()) === 1 && (await p.getByRole("button", { name: "Save draft" }).count()) === 1);
  await p.getByRole("button", { name: "Archive" }).click();
  await p.getByRole("button", { name: "Yes, archive" }).click();
  await p.waitForURL(/notice=questionArchived/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("archived question is read-only", (await p.locator("#questionText").count()) === 0 && (await p.getByText("This question is archived").count()) === 1);
  await shot(p, "archived-readonly.png");
  await p.getByRole("button", { name: "Restore to draft" }).click();
  await p.getByRole("button", { name: "Restore", exact: true }).click();
  await p.waitForURL(/notice=questionRestored/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("restored to draft and editable", (await p.locator("#questionText").count()) === 1);

  // ---------------------------------------------------------------- Client admin: edit without publish
  await go(p, `${Q}/${qid(1)}?as=client`);
  check("client cannot edit a published question", (await p.locator("#questionText").count()) === 0 && (await p.getByText("Only administrators with publishing permission").count()) === 1);
  check("client has no unpublish/archive on published", (await p.getByRole("button", { name: "Unpublish" }).count()) === 0 && (await p.getByRole("button", { name: "Archive" }).count()) === 0);
  await shot(p, "client-published-locked.png");

  await go(p, `${Q}/${qid(6)}?as=client`);
  check("client can edit a draft", (await p.locator("#questionText").count()) === 1);
  check("client sees Save draft but no Publish", (await p.getByRole("button", { name: "Save draft" }).count()) === 1 && (await p.getByRole("button", { name: "Publish" }).count()) === 0);
  check("client sees publishing-permission note", (await p.getByText("An administrator with publishing permission will publish them").count()) === 1);
  await shot(p, "client-draft-editor.png");

  // Forge a publish submission from the browser: the server must refuse it.
  await p.fill("#explanation", "Forged publish attempt.");
  await p.evaluate(() => {
    const form = document.querySelector("main form[aria-busy]");
    const button = document.createElement("button");
    button.type = "submit";
    button.name = "intent";
    button.value = "publish";
    button.id = "forged";
    button.textContent = "forged";
    form.appendChild(button);
  });
  await p.click("#forged");
  await p.locator("main [role=alert]").first().waitFor({ timeout: 20000 });
  check("server rejects forged publish without content.publish", (await alertText(p)).includes("Publishing permission is required"));
  check("content kept after permission error", (await p.inputValue("#explanation")) === "Forged publish attempt.");
  await go(p, `${Q}?as=client&status=published&q=Demonstration%20question%206%20for%20Algebraic`);
  check("forged publish did not publish the question", (await rows(p).count()) === 0);

  await go(p, `${Q}/${qid(6)}?as=client`);
  await p.fill("#source", "Client edit");
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.waitForURL(/notice=questionSaved/, { timeout: 20000 });
  check("client saves draft", (await p.inputValue("#source")) === "Client edit");

  await go(p, `${Q}/${qid(19)}?as=client`);
  check("client (content.edit) can restore an archived question to draft", (await p.getByRole("button", { name: "Restore to draft" }).count()) === 1);

  // ---------------------------------------------------------------- Viewer and support
  await go(p, `${Q}?as=viewer`);
  check("viewer sees view-only banner", (await p.getByText("view-only access to questions").count()) === 1);
  check("viewer has no create links", (await p.getByRole("link", { name: /New (objective|theory) question/ }).count()) === 0);
  check("viewer rows offer View", (await rows(p).first().getByRole("link", { name: "View" }).count()) === 1);
  await shot(p, "viewer-bank.png");
  await go(p, `${Q}/${qid(2)}?as=viewer`);
  check("viewer detail is read-only preview with answers", (await p.locator("#questionText").count()) === 0 && (await p.getByText("Marking scheme").count()) === 1 && (await p.locator("main button").count()) === 0);
  await shot(p, "viewer-detail.png");
  await go(p, `${Q}/new?as=viewer`);
  check("viewer blocked from new question", (await p.locator("#questionText").count()) === 0);
  await go(p, `${Q}?as=support`);
  check("support (no content.view) blocked from bank", (await p.locator("main table").count()) === 0);
  await go(p, `${Q}/${qid(1)}?as=support`);
  check("support blocked from detail", (await p.locator("main").innerText()).includes("Solve for") === false);

  // ---------------------------------------------------------------- States, dark, locales
  await go(p, `${Q}?as=super&state=error`);
  check("load error state", (await p.getByText("Questions could not be loaded").count()) >= 1);
  await go(p, `${Q}?as=super&state=empty`);
  check("empty state", (await p.getByText("No questions yet").count()) === 1);
  await shot(p, "bank-empty.png");
  await go(p, `${Q}/new?as=super&state=empty`);
  check("new question without topics explains why", (await p.getByText("Add a topic first").count()) === 1);
  await go(p, `${Q}?as=super&theme=dark`);
  await shot(p, "bank-dark.png");
  await go(p, `${Q}/${qid(2)}?as=super&theme=dark`);
  await shot(p, "editor-theory-dark.png");
  await go(p, `${Q}/${qid(1)}?as=super&theme=dark`);
  await shot(p, "editor-objective-dark.png");
  await p.click("#topicId");
  await p.waitForTimeout(400);
  const darkMenu = await p.locator("[role=listbox]").evaluate((el) => getComputedStyle(el.parentElement).backgroundColor);
  check("editor dropdown opaque in dark theme", /^rgb\(/.test(darkMenu) && Number(darkMenu.match(/\d+/)[0]) < 60, darkMenu);
  await shot(p, "editor-topic-dark-open.png");
  await p.keyboard.press("Escape");
  await go(p, `${Q}/batch?as=super&subject=${MATHS}&topic=${ALGEBRA}&theme=dark`);
  await shot(p, "batch-dark.png");
  for (const locale of ["fr", "it"]) {
    await ctx.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    await go(p, `${Q}?as=super`);
    await assertLayout(p, `bank ${locale}`);
    check(`bank ${locale} translated`, !(await p.locator("main h1").innerText()).includes("Question bank"));
    await shot(p, `bank-${locale}.png`);
    await go(p, `${Q}/${qid(1)}?as=super`);
    await assertLayout(p, `editor ${locale}`);
    check(`question content not translated (${locale})`, (await p.inputValue("#questionText")).startsWith("Solve for"));
    await shot(p, `editor-${locale}.png`);
    await go(p, `${Q}/batch?as=super&subject=${MATHS}&topic=${ALGEBRA}`);
    await assertLayout(p, `batch ${locale}`);
    check(`batch ${locale} translated`, !(await p.locator("main h1").innerText()).includes("Add multiple questions"));
    await shot(p, `batch-${locale}.png`);
  }
  await ctx.clearCookies();
  await ctx.close();

  // ---------------------------------------------------------------- Tablet and phones
  for (const [width, height, mobile] of [[820, 1180, false], [390, 844, true], [360, 780, true]]) {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
    const m = await c.newPage();
    for (const [name, path] of [
      ["bank", `${Q}?as=super`],
      ["editor-objective", `${Q}/${qid(1)}?as=super`],
      ["editor-theory", `${Q}/${qid(2)}?as=super`],
      ["new-objective", `${Q}/new?as=super&type=objective`],
      ["batch", `${Q}/batch?as=super&subject=${MATHS}&topic=${ALGEBRA}`],
      ["topic-new", `/dev/admin-content/topics/new?as=super`],
    ]) {
      await go(m, path);
      await assertLayout(m, `${name} ${width}px`);
      await shot(m, `${name}-${width}.png`);
    }
    await go(m, `${Q}/${qid(1)}?as=super`);
    const previewHidden = await m.locator("aside").isHidden();
    await m.getByRole("tab", { name: "Student preview" }).click();
    await m.waitForTimeout(150);
    check(`${width}px: preview tab swaps panes`, previewHidden && (await m.locator("aside").isVisible()) && (await m.locator("#questionText").isHidden()));
    await shot(m, `preview-tab-${width}.png`);
    await c.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
