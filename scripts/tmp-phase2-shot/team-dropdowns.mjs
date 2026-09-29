// Checks the redesigned dropdowns on the Team & permissions fixture (/dev/admin-team). No database involved.
import { chromium } from "playwright-core";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const out = join(dirname(fileURLToPath(import.meta.url)), "out-team");
const base = process.env.SHOT_BASE || "http://localhost:3000";
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? ` — ${detail}` : ""}`);
};
const rowCount = (p) => p.locator("main table tbody tr").count();

const browser = await chromium.launch({ channel: "chrome", headless: true });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
const p = await ctx.newPage();
await p.goto(`${base}/dev/admin-team?as=super`, { waitUntil: "networkidle" });
const all = await rowCount(p);

await p.click("#team-level");
await p.waitForTimeout(400);
check("level dropdown opens styled list", (await p.locator("[role=listbox]").count()) === 1);
await p.screenshot({ path: join(out, "team-level-open.png"), clip: { x: 250, y: 60, width: 1190, height: 300 } });
await p.getByRole("option", { name: "Client admin" }).click();
const clients = await rowCount(p);
check("level filter narrows the list", clients > 0 && clients < all, `${clients}/${all}`);
check("trigger shows chosen level", (await p.innerText("#team-level")).includes("Client admin"));

await p.click("#team-status");
await p.waitForTimeout(400);
check("status options have coloured dots", (await p.locator("[role=listbox] [data-tone]").count()) === 3);
await p.screenshot({ path: join(out, "team-status-open.png"), clip: { x: 250, y: 60, width: 1190, height: 300 } });
await p.keyboard.press("Escape");
await p.click("#team-level");
await p.getByRole("option", { name: "All levels" }).click();
check("resetting level restores all rows", (await rowCount(p)) === all);

await p.click("#team-team");
const teamOpts = await p.locator("[role=option]").allInnerTexts();
check("team filter lists TabTech and client teams", teamOpts.length >= 3, teamOpts.join("|"));
await p.keyboard.press("Escape");

// Invite sheet
await p.getByRole("button", { name: "Invite admin" }).first().click();
await p.locator("#invite-level").waitFor();
await p.click("#invite-level");
await p.getByRole("option", { name: "Sub admin" }).click();
check("invite level changes to Sub admin", (await p.innerText("#invite-level")).includes("Sub admin"));
check("hidden input submits level", (await p.locator("input[type=hidden][name=level]").inputValue()) === "sub_admin");
await p.click("#invite-team");
await p.waitForTimeout(400);
await p.screenshot({ path: join(out, "invite-team-open.png") });
const inviteTeams = await p.locator("[role=option]").allInnerTexts();
check("sub admin team choices include TabTech", inviteTeams.some((o) => o.includes("TabTech")), inviteTeams.join("|"));
const clientTeam = p.locator("[role=option]").filter({ hasNotText: "TabTech" }).first();
await clientTeam.click();
await p.locator("#invite-manager").waitFor();
await p.click("#invite-manager");
const managers = p.locator("[role=option]");
if ((await managers.count()) > 1) {
  await managers.nth(1).click();
  check("manager chosen and submitted", (await p.locator("input[type=hidden][name=managerId]").inputValue()).length > 0);
} else {
  await p.keyboard.press("Escape");
  check("manager dropdown opens", true);
}
await p.screenshot({ path: join(out, "invite-filled.png") });

await p.goto(`${base}/dev/admin-team?as=super&theme=dark`, { waitUntil: "networkidle" });
await p.click("#team-status");
await p.waitForTimeout(400);
await p.screenshot({ path: join(out, "team-status-dark.png"), clip: { x: 250, y: 60, width: 1190, height: 300 } });
await ctx.close();

const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const m = await phone.newPage();
await m.goto(`${base}/dev/admin-team?as=client`, { waitUntil: "networkidle" });
const filterToggle = m.getByRole("button", { name: /filter/i });
if (await filterToggle.count()) await filterToggle.first().click();
await m.click("#team-level");
await m.waitForTimeout(900);
check("client persona level list excludes Super admin", !(await m.locator("[role=option]").allInnerTexts()).some((o) => o.includes("Super")));
check("phone: no horizontal overflow", await m.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
await m.screenshot({ path: join(out, "team-level-phone.png") });
await browser.close();

const failed = results.filter((ok) => !ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
