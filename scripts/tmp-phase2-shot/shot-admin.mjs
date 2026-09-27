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

const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);

async function checks(page) {
  const out = {};
  for (const as of ["super", "client", "support"]) {
    await goto(page, `/dev/admin-dashboard?as=${as}`);
    out[as] = await page.evaluate(() => ({
      nav: [...document.querySelectorAll("nav[aria-label] a[aria-current], nav[aria-label] a")]
        .filter((a) => a.closest("[data-mode='desktop']"))
        .map((a) => a.textContent.trim()),
      metrics: [...document.querySelectorAll("section[aria-label] p:first-of-type")].map((p) => p.textContent.trim()).slice(0, 6),
      sections: [...document.querySelectorAll("h2")].map((h) => h.textContent.trim()),
      renderedMetricValues: [...document.querySelectorAll("section[aria-label] p:nth-of-type(2)")].map((p) => p.textContent.trim()),
    }));
  }
  await goto(page, "/dev/admin-dashboard?as=super&state=error");
  out.errorState = await page.evaluate(() => document.querySelector("[role='alert']")?.textContent);
  await goto(page, "/dev/admin-dashboard?as=super&state=empty");
  out.emptyState = await page.evaluate(() => [...document.querySelectorAll("p")].map((p) => p.textContent).filter((t) => /No |yet/.test(t)));
  console.log(JSON.stringify(out, null, 2));
}

async function main() {
  const browser = await chromium.launch({ channel: "chrome", headless: true });

  {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await goto(page, "/dev/admin-dashboard?as=super");
    await shot(page, "admin-dashboard-super-desktop.png", true);
    await goto(page, "/dev/admin-dashboard?as=client");
    await shot(page, "admin-dashboard-client-desktop.png", true);
    await goto(page, "/dev/admin-dashboard?as=support");
    await shot(page, "admin-dashboard-support-desktop.png", true);
    await goto(page, "/dev/admin-dashboard?as=super&theme=dark");
    await shot(page, "admin-dashboard-super-desktop-dark.png", true);
    await goto(page, "/dev/admin-dashboard?as=super&state=error");
    await shot(page, "admin-dashboard-error-desktop.png");
    await goto(page, "/dev/admin-team?as=super");
    await shot(page, "admin-team-super-desktop.png", true);
    await goto(page, "/dev/admin-team?as=client");
    await shot(page, "admin-team-client-desktop.png", true);
    await goto(page, "/dev/admin-team?as=super&theme=dark");
    await shot(page, "admin-team-super-desktop-dark.png", true);

    await goto(page, "/dev/admin-team?as=super");
    await page.getByRole("button", { name: /Invite admin/ }).click();
    await page.waitForTimeout(300);
    const inviteFocus = await page.evaluate(() => document.activeElement?.id);
    await shot(page, "admin-team-invite-desktop.png");
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const inviteClosed = await page.evaluate(() => !document.querySelector("[role='dialog']"));

    const editButtons = page.getByRole("button", { name: /Permissions.*Yaw Boateng/ });
    console.log(`visible edit buttons for one row at desktop: ${await editButtons.count()}`);
    await editButtons.first().click();
    await page.waitForTimeout(300);
    await page.getByLabel(/View content/).first().check();
    await page.waitForTimeout(150);
    const dirtyShown = await page.evaluate(() => document.body.innerText.includes("Unsaved changes"));
    await shot(page, "admin-team-editor-desktop.png");
    page.once("dialog", (dialog) => dialog.dismiss());
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const stillOpenAfterDismiss = await page.evaluate(() => Boolean(document.querySelector("[role='dialog']")));
    console.log(JSON.stringify({ inviteFocus, inviteClosed, dirtyShown, stillOpenAfterDismiss }));

    await goto(page, "/dev/admin-team?as=client");
    await page.getByRole("button", { name: /Invite admin/ }).click();
    await page.waitForTimeout(300);
    const clientLevels = await page.evaluate(() => [...document.querySelectorAll("#invite-level option")].map((o) => o.textContent));
    const unavailable = await page.evaluate(() => document.querySelectorAll("input[type=checkbox]:disabled").length);
    console.log(JSON.stringify({ clientLevels, disabledPermissionBoxes: unavailable }));
    await shot(page, "admin-team-invite-client-desktop.png");

    await goto(page, "/dev/admin-support?as=support");
    await shot(page, "admin-support-shell-desktop.png");
    await goto(page, "/admin/invite");
    await page.waitForTimeout(600);
    await shot(page, "admin-invite-invalid-desktop.png");
    await checks(page);
    await context.close();
  }

  {
    const context = await browser.newContext({ viewport: { width: 768, height: 1024 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await goto(page, "/dev/admin-dashboard?as=super");
    await shot(page, "admin-dashboard-tablet-768.png", true);
    await goto(page, "/dev/admin-team?as=super");
    await shot(page, "admin-team-tablet-768.png", true);
    console.log(`tablet overflow=${await overflow(page)}`);
    await context.close();
  }

  for (const width of [390, 360]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    await goto(page, "/dev/admin-dashboard?as=super");
    const dashOverflow = await overflow(page);
    await shot(page, `admin-dashboard-mobile-${width}.png`, true);
    await page.getByRole("button", { name: "Open menu" }).click();
    await page.waitForTimeout(300);
    const drawer = await page.evaluate(() => {
      const dialog = document.querySelector("#admin-nav-drawer");
      const nav = dialog?.querySelector("nav");
      return {
        open: Boolean(dialog),
        focusInside: dialog?.contains(document.activeElement) ?? false,
        navScrollable: nav ? getComputedStyle(nav).overflowY : null,
        signOutVisible: (() => {
          const button = dialog?.querySelector("form button[type=submit]");
          if (!button) return false;
          const box = button.getBoundingClientRect();
          return box.bottom <= window.innerHeight && box.top >= 0;
        })(),
      };
    });
    await shot(page, `admin-drawer-mobile-${width}.png`);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(200);
    const focusReturned = await page.evaluate(() => document.activeElement?.getAttribute("aria-controls") === "admin-nav-drawer");
    await goto(page, "/dev/admin-team?as=super");
    const teamOverflow = await overflow(page);
    await shot(page, `admin-team-mobile-${width}.png`, true);
    await goto(page, "/dev/admin-team?as=client");
    await shot(page, `admin-team-client-mobile-${width}.png`, true);
    await page.getByRole("button", { name: /Invite admin/ }).click();
    await page.waitForTimeout(300);
    await shot(page, `admin-team-invite-mobile-${width}.png`);
    console.log(`mobile ${width}: ${JSON.stringify({ dashOverflow, teamOverflow, drawer, focusReturned })}`);
    await context.close();
  }

  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
