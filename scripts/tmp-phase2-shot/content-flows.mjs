// Browser checks for the subjects/topics fixture (/dev/admin-content). No database involved.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-content");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3002";
const D = "/dev/admin-content";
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
    const header = document.querySelector("header");
    const h1 = document.querySelector("main h1");
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    };
    return {
      overflowX: document.documentElement.scrollWidth > innerWidth + 1,
      h1Below: h1 && header ? h1.getBoundingClientRect().top >= header.getBoundingClientRect().bottom - 1 : true,
      smallTargets: [...document.querySelectorAll("main a, main button, main input, main select")]
        .filter(visible)
        .filter((el) => el.type !== "hidden" && el.type !== "checkbox")
        .map((el) => ({ h: el.getBoundingClientRect().height, t: (el.textContent || el.name || "").trim().slice(0, 30) }))
        .filter((x) => x.h < 24),
    };
  });

async function assertLayout(page, label) {
  const l = await layout(page);
  check(`${label}: no horizontal overflow`, !l.overflowX);
  check(`${label}: heading below top bar`, l.h1Below);
  check(`${label}: no tiny targets`, l.smallTargets.length === 0, JSON.stringify(l.smallTargets));
}

const text = (page, sel) => page.locator(sel).first().innerText();

async function pick(page, id, label) {
  await page.click(`#${id}`);
  await page.locator(`[role=listbox] [role=option]`, { hasText: label }).first().click();
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();

  // Subjects list
  await go(p, `${D}/subjects?as=super&reset=1`);
  await go(p, `${D}/subjects?as=super`);
  await assertLayout(p, "subjects desktop");
  const rows = await p.locator("table tbody tr").count();
  check("subjects table lists 5 fixture subjects", rows === 5, String(rows));
  const mathsRow = await p.locator("table tbody tr", { hasText: "Mathematics" }).innerText();
  check("maths counts: 4 topics, 15 published, 9 drafts", /\b4\b[\s\S]*\b15\b[\s\S]*\b9\b/.test(mathsRow), mathsRow);
  await shot(p, "subjects-desktop.png");

  await p.fill("#subject-search", "integr");
  await p.click("form[role=search] button[type=submit]");
  await p.waitForLoadState("networkidle");
  check("search filters to Integrated Science", (await p.locator("table tbody tr").count()) === 1);
  await go(p, `${D}/subjects?as=super`);
  await p.click("#subject-status");
  await p.waitForTimeout(400);
  await shot(p, "subjects-status-open.png");
  await p.locator("[role=listbox] [role=option]", { hasText: /^Inactive$/ }).click();
  await p.click("form[role=search] button[type=submit]");
  await p.waitForURL(/status=inactive/);
  await p.waitForLoadState("networkidle");
  check("custom status dropdown submits the filter", (await p.locator("table tbody tr").count()) === 1);
  await go(p, `${D}/subjects?as=super&status=inactive`);
  check("status filter shows inactive only", (await p.locator("table tbody tr").count()) === 1 && (await text(p, "table tbody tr")).includes("Biology"));
  await go(p, `${D}/subjects?as=super&q=zzz`);
  check("no-match empty state", (await p.getByText("No subjects match").count()) === 1);
  await shot(p, "subjects-no-match.png");

  // Status toggle
  await go(p, `${D}/subjects?as=super`);
  await p.getByRole("button", { name: "Activate Biology" }).first().click();
  await p.waitForTimeout(150);
  const pendingLabel = await p.locator("table tbody tr", { hasText: "Biology" }).locator("button").innerText();
  check("toggle shows pending label", pendingLabel.includes("Updating"), pendingLabel);
  await p.getByRole("button", { name: "Deactivate Biology" }).first().waitFor({ timeout: 15000 });
  check("toggle activates Biology", (await p.locator("table tbody tr", { hasText: "Biology" }).innerText()).includes("Active"));
  await p.getByRole("button", { name: "Deactivate Biology" }).first().click();
  await p.getByRole("button", { name: "Activate Biology" }).first().waitFor({ timeout: 15000 });

  // Create subject: validation, pending, double submit, success
  await go(p, `${D}/subjects/new?as=super`);
  await assertLayout(p, "new subject desktop");
  await p.click("#catalogueSlug");
  const optionCount = await p.locator("[role=listbox] [role=option]").count();
  const groupLabels = await p.locator("[role=listbox] [role=presentation]").allInnerTexts();
  check("catalogue select excludes subjects already in the bank", !(await p.locator("[role=listbox] [role=option]", { hasText: /^Biology$/ }).count()) && optionCount > 40, String(optionCount));
  check("catalogue select shows group headings for remaining subjects", groupLabels.some((label) => /elective/i.test(label)), groupLabels.join("|"));
  await p.waitForTimeout(400);
  await shot(p, "subject-new-catalogue-open.png");
  await p.keyboard.press("Escape");
  await p.click("main button[type=submit]");
  await p.locator("main [role=alert]").first().waitFor();
  check("empty submit shows summary", (await text(p, "main [role=alert]")).includes("correct the highlighted"));
  check("catalogue field error shown", (await p.locator("#catalogueSlug-error").innerText()).includes("approved catalogue"));
  check("error summary receives focus", await p.evaluate(() => document.activeElement?.getAttribute("role") === "alert"));
  check("invalid field flagged", (await p.getAttribute("#catalogueSlug", "data-invalid")) === "true");
  await shot(p, "subject-new-errors.png");

  await pick(p, "catalogueSlug", /^Physics$/);
  await p.fill("#description", "Elective WASSCE Physics.");
  await p.fill("#displayOrder", "abc");
  await p.click("main button[type=submit]");
  await p.locator("#displayOrder-error").waitFor();
  check("order validation message", (await p.locator("#displayOrder-error").innerText()).includes("whole number"));
  check("typed values kept after error", (await p.inputValue("#description")) === "Elective WASSCE Physics." && (await p.inputValue("input[name=catalogueSlug]")) === "physics");

  await p.fill("#displayOrder", "");
  const submit = p.locator("main button[type=submit]");
  await submit.click();
  await p.waitForTimeout(120);
  check("submit disabled while saving", await submit.isDisabled());
  check("saving label shown", (await submit.innerText()).includes("Saving"));
  await submit.click({ force: true, timeout: 1000 }).catch(() => {});
  await shot(p, "subject-new-pending.png");
  await p.waitForURL(/\/subjects\/[0-9a-f-]{36}\?/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  check("create redirects to detail with notice", (await p.getByText("Subject added").count()) === 1);
  check("new subject slug comes from catalogue", (await p.locator("dl").innerText()).includes("physics"));
  check("new subject shows Elective type", (await p.locator("dl").innerText()).includes("Elective"));
  await shot(p, "subject-created.png");
  const physicsUrl = p.url();

  await go(p, `${D}/subjects?as=super`);
  check("double submit created only one subject", (await p.locator("table tbody tr", { hasText: "Physics" }).count()) === 1);

  // Edit subject
  await p.goto(physicsUrl.replace(/&?notice=[^&]+/, ""), { waitUntil: "networkidle" });
  await p.fill("#name", "english language");
  await p.click("main button[type=submit]");
  await p.locator("#name-error").waitFor();
  check("duplicate name rejected (case-insensitive)", (await p.locator("#name-error").innerText()).includes("already in use"));
  await p.fill("#name", "Physics (Elective)");
  await p.click("main button[type=submit]");
  await p.getByText("Subject changes saved").waitFor({ timeout: 20000 });
  check("edit saves and keeps slug", (await p.locator("dl").innerText()).includes("physics") && (await p.inputValue("#name")) === "Physics (Elective)");
  await assertLayout(p, "subject detail desktop");
  await shot(p, "subject-edit-saved.png");

  // Topics
  await go(p, `${D}/topics?as=super&subject=22222222-2222-4222-8222-222222222222`);
  await assertLayout(p, "topics desktop");
  check("topics list shows 4 maths topics", (await p.locator("table tbody tr").count()) === 4);
  check("picker marks current subject", (await p.locator("nav [aria-current=page]").innerText()).includes("Mathematics"));
  await shot(p, "topics-desktop.png");

  await p.getByRole("link", { name: "Add topic" }).first().click();
  await p.waitForURL(/topics\/new/);
  await p.waitForLoadState("networkidle");
  check("new topic preselects subject", (await p.inputValue("input[name=subjectId]")) === "22222222-2222-4222-8222-222222222222");
  await p.fill("#name", "algebraic processes");
  await p.click("main button[type=submit]");
  await p.locator("#name-error").waitFor();
  check("duplicate topic in subject rejected", (await p.locator("#name-error").innerText()).includes("already in use"));
  await shot(p, "topic-new-error.png");
  await p.fill("#name", "Vectors and transformation");
  await p.fill("#syllabusReference", "CM 6");
  await p.click("main button[type=submit]");
  await p.waitForURL(/notice=topicCreated/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  const newRow = p.locator("table tbody tr", { hasText: "Vectors and transformation" });
  check("created topic listed with next order 5", (await newRow.innerText()).trim().startsWith("5"));
  check("created topic highlighted + notice", (await newRow.getAttribute("class"))?.length > 0 && (await p.getByText("Topic added").count()) === 1);
  await shot(p, "topic-created.png");

  await newRow.getByRole("link", { name: /Edit Vectors/ }).click();
  await p.waitForURL(/topics\/[0-9a-f-]{36}/);
  await p.waitForLoadState("networkidle");
  check("topic subject is locked on edit", (await p.getAttribute("#subjectLocked", "readonly")) !== null && !(await p.locator("#subjectId").count()));
  await p.fill("#name", "Vectors");
  await p.fill("#displayOrder", "9");
  await p.click("main button[type=submit]");
  await p.getByText("Topic changes saved").waitFor({ timeout: 20000 });
  check("topic edit saved", (await p.inputValue("#name")) === "Vectors" && (await p.inputValue("#displayOrder")) === "9");
  await assertLayout(p, "topic detail desktop");
  await shot(p, "topic-edit-saved.png");

  // Inactive subject messaging
  await go(p, `${D}/topics?as=super&subject=f1000000-0000-4000-8000-0000000000b1`);
  check("inactive subject warning + empty topics", (await p.getByText("This subject is inactive").count()) === 1 && (await p.getByText("No topics in Biology yet").count()) === 1);
  await shot(p, "topics-empty-inactive.png");

  // Viewer (content.view only)
  await go(p, `${D}/subjects?as=viewer`);
  check("viewer sees view-only banner", (await p.getByText("view-only access").count()) === 1);
  check("viewer has no add, edit or status controls", (await p.getByRole("link", { name: "Add subject" }).count()) === 0 && (await p.locator("table button").count()) === 0);
  check("viewer rows offer View", (await p.getByRole("link", { name: "View Mathematics" }).count()) >= 1);
  await shot(p, "viewer-subjects.png");
  await go(p, `${D}/subjects/22222222-2222-4222-8222-222222222222?as=viewer`);
  check("viewer detail is read-only", (await p.locator("form input[name=name]").count()) === 0 && (await p.getByText("About this subject").count()) === 1);
  await shot(p, "viewer-subject-detail.png");
  await go(p, `${D}/subjects/new?as=viewer`);
  check("viewer blocked from add subject page", (await p.locator("#catalogueSlug").count()) === 0);
  await go(p, `${D}/topics?as=viewer`);
  check("viewer topics have no toggles", (await p.locator("table button").count()) === 0);
  await go(p, `${D}/subjects?as=support`);
  check("support agent (no content.view) blocked", (await p.locator("table").count()) === 0);
  await shot(p, "support-forbidden.png");

  // States, theme, locales
  await go(p, `${D}/subjects?as=super&state=error`);
  check("load error state", (await p.getByText("could not be loaded").count()) >= 1);
  await go(p, `${D}/subjects?as=super&state=empty`);
  check("empty state offers add", (await p.getByText("No subjects yet").count()) === 1);
  await shot(p, "subjects-empty.png");
  await go(p, `${D}/topics?as=super&theme=dark&subject=22222222-2222-4222-8222-222222222222`);
  await shot(p, "topics-dark.png");
  await go(p, `${D}/subjects/22222222-2222-4222-8222-222222222222?as=super&theme=dark`);
  await shot(p, "subject-detail-dark.png");
  for (const locale of ["fr", "it"]) {
    await ctx.addCookies([{ name: "NEXT_LOCALE", value: locale, url: base }]);
    await go(p, `${D}/subjects?as=super`);
    await assertLayout(p, `subjects ${locale}`);
    await shot(p, `subjects-${locale}.png`);
    await go(p, `${D}/topics/new?as=super&subject=22222222-2222-4222-8222-222222222222`);
    await assertLayout(p, `new topic ${locale}`);
  }
  await ctx.clearCookies();
  await ctx.close();

  // Tablet and phones
  for (const [width, height, mobile] of [[820, 1180, false], [390, 844, true], [360, 780, true]]) {
    const c = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: mobile ? 2 : 1, isMobile: mobile, hasTouch: mobile });
    const m = await c.newPage();
    for (const [name, path] of [
      ["subjects", `${D}/subjects?as=super`],
      ["topics", `${D}/topics?as=super&subject=22222222-2222-4222-8222-222222222222`],
      ["subject-detail", `${D}/subjects/22222222-2222-4222-8222-222222222222?as=super`],
      ["topic-new", `${D}/topics/new?as=super&subject=22222222-2222-4222-8222-222222222222`],
    ]) {
      await go(m, path);
      await assertLayout(m, `${name} ${width}px`);
      await shot(m, `${name}-${width}.png`);
    }
    if (width === 390) {
      await go(m, `${D}/topics?as=super&subject=22222222-2222-4222-8222-222222222222`);
      await pick(m, "topic-subject", "English");
      await m.click("form:has(#topic-subject) button[type=submit]");
      await m.waitForLoadState("networkidle");
      check("phone subject picker switches subject", (await m.locator("#topics-heading").innerText()).includes("English"));
    }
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
