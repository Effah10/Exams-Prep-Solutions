// Browser Back-button guard checks for the question editor fixture (/dev/admin-content/questions). No database.
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = join(here, "out-editor");
mkdirSync(outDir, { recursive: true });
const base = process.env.SHOT_BASE || "http://localhost:3000";
const Q = "/dev/admin-content/questions";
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

const onEditor = (page, n) => new URL(page.url()).pathname.endsWith(qid(n));
const onBank = (page) => new URL(page.url()).pathname === Q;

/** Opens the editor from the bank by a client-side navigation, so Back has somewhere in-app to go. */
async function openFromBank(page, n) {
  await go(page, `${Q}?as=super`);
  await page.evaluate((href) => {
    const a = document.createElement("a");
    a.href = href;
    a.textContent = "open";
    a.id = "open-editor";
    document.querySelector("main").appendChild(a);
  }, `${Q}/${qid(n)}?as=super`);
  await page.click("#open-editor");
  await page.locator("#questionText").waitFor({ timeout: 30000 });
  await page.waitForLoadState("networkidle");
}

async function back(page, answer) {
  let message = null;
  const handler = async (dialog) => {
    message = dialog.message();
    await (answer === "accept" ? dialog.accept() : dialog.dismiss());
  };
  page.on("dialog", handler);
  await page.goBack({ waitUntil: "commit", timeout: 10000 }).catch(() => null);
  await page.waitForTimeout(1200);
  page.off("dialog", handler);
  return message;
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  await go(p, `${Q}?as=super&reset=1`);

  // No edits: Back leaves without a prompt.
  await openFromBank(p, 6);
  let msg = await back(p, "dismiss");
  check("clean editor: Back leaves without a prompt", msg === null && onBank(p), `${msg} ${p.url()}`);

  // Edits + Back, choose Stay.
  await openFromBank(p, 6);
  await p.fill("#questionText", "Unsaved back-button edit");
  msg = await back(p, "dismiss");
  check("edited editor: Back asks before leaving", (msg ?? "").includes("unsaved changes"), String(msg));
  check("Stay keeps the editor open", onEditor(p, 6), p.url());
  check("Stay keeps the edits", (await p.inputValue("#questionText")) === "Unsaved back-button edit");
  await p.screenshot({ path: join(outDir, "back-stay.png"), fullPage: false });

  // Second Back after staying still asks (guard re-armed).
  msg = await back(p, "dismiss");
  check("guard re-armed: second Back asks again", (msg ?? "").includes("unsaved changes") && onEditor(p, 6));
  check("edits still present after second Stay", (await p.inputValue("#questionText")) === "Unsaved back-button edit");

  // Choose Leave.
  msg = await back(p, "accept");
  check("Leave goes back to the bank", msg !== null && onBank(p), p.url());
  // Save, then Back: no prompt.
  await openFromBank(p, 6);
  await p.fill("#source", `Back test ${Date.now()}`);
  await p.getByRole("button", { name: "Save draft" }).click();
  await p.waitForURL(/notice=questionSaved/, { timeout: 20000 });
  await p.waitForLoadState("networkidle");
  const prompts = [];
  p.on("dialog", async (d) => {
    prompts.push(d.message());
    await d.dismiss();
  });
  for (let i = 0; i < 3 && !onBank(p); i += 1) {
    await p.goBack({ waitUntil: "commit", timeout: 10000 }).catch(() => null);
    await p.waitForTimeout(1200);
  }
  check("after saving, Back never prompts", prompts.length === 0, prompts.join(" | "));
  check("after saving, Back reaches the bank", onBank(p), p.url());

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
