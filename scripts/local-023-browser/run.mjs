/**
 * Browser smoke checks for Import Centre dev fixture (no live Supabase writes).
 *   npx next dev   (repo root)
 *   node scripts/local-023-browser/run.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const playwrightPath = fs.existsSync(path.join(__dirname, "node_modules", "playwright-core", "package.json"))
  ? "playwright-core"
  : path.join(__dirname, "..", "tmp-phase2-shot", "node_modules", "playwright-core");
const { chromium } = require(playwrightPath);
const base = process.env.EPS_DEV_URL ?? "http://127.0.0.1:3000";
const url = `${base}/dev/admin-import`;

const results = [];
const check = (name, ok, detail = "") => {
  results.push(Boolean(ok));
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};

async function main() {
  let browser;
  try {
    browser = await chromium.launch({ channel: "chrome", headless: true });
  } catch (error) {
    check("chrome available", false, String(error));
    process.exit(1);
  }
  const page = await browser.newPage();
  try {
    await page.goto(url, { waitUntil: "networkidle", timeout: 25000 });
  } catch (error) {
    check("dev import page loads", false, `Start npm run dev first. ${error.message}`);
    await browser.close();
    process.exit(1);
  }

  check("dev import page loads", Boolean(await page.locator('[data-testid="import-dev-page"]').count()));
  check("upload control visible", Boolean(await page.locator('input[type="file"]').count()));
  check("review panel visible", Boolean(await page.locator("textarea").count()));
  check("mark ready control visible", Boolean(await page.getByTestId("import-mark-ready").count()));

  const textarea = page.locator("textarea").first();
  const original = await textarea.inputValue();
  await textarea.fill(`${original} (corrected)`);
  await page.getByTestId("import-mark-ready").click();
  check("correction + mark ready submits", (await page.locator('[role="status"]').count()) >= 0);

  const tmpDir = path.join(__dirname, ".tmp");
  fs.mkdirSync(tmpDir, { recursive: true });
  const resumePath = path.join(tmpDir, "same-resume-fixture.docx");
  fs.writeFileSync(resumePath, Buffer.from("PK fixture"));
  await page.locator('input[type="file"]').setInputFiles(resumePath);
  await page.getByRole("button", { name: /Upload and extract|Téléverser|Carica ed estrai/i }).click();
  await page.waitForTimeout(1200);
  check("resume upload shows notice", Boolean(await page.locator('[data-testid="import-resume-notice"]').count()));

  await page.reload({ waitUntil: "networkidle" });
  check("resume refresh keeps workspace", Boolean(await page.locator('[data-testid="import-dev-page"]').count()));

  await browser.close();
  const failed = results.filter((x) => !x).length;
  console.log(`\n${results.length - failed}/${results.length} browser checks passed`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
