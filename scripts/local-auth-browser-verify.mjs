/**
 * Browser smoke test for auth-page failure recovery with an isolated,
 * deliberately unavailable loopback Auth target. This never contacts hosted
 * Supabase and does not claim credential or email-delivery integration.
 *
 * Start the app with NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:59999, then:
 *   node scripts/local-auth-browser-verify.mjs
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const requireBrowser = createRequire(path.join(here, "local-023-browser", "package.json"));
const { chromium } = requireBrowser("playwright-core");
const base = process.env.EPS_AUTH_APP_URL ?? "http://127.0.0.1:3100";
const executablePath = process.env.EPS_BROWSER_PATH ?? "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe";

const browser = await chromium.launch({ executablePath, headless: true });
const page = await browser.newPage();
const pageErrors = [];
page.on("pageerror", (error) => pageErrors.push(error.message));

try {
  await page.goto(`${base}/login`, { waitUntil: "networkidle" });
  await page.locator("#email").fill("confirmed.student@example.test");
  await page.locator("#password").fill("password1");
  await page.getByRole("button", { name: "Log in" }).click();
  await page.getByText("We could not connect just now.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Log in" }).isEnabled(), true);
  console.log("PASS login transport failure stays in the form and re-enables submit");

  await page.goto(`${base}/register`, { waitUntil: "networkidle" });
  await page.locator("#fullName").fill("Local Test Student");
  await page.locator("#email").fill("new.student@example.test");
  await page.locator("#phone").fill("201234567");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#schoolName").fill("Local Test School");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.locator("#password").fill("password1");
  await page.locator("#confirmPassword").fill("password1");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("We could not connect just now.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Create account" }).isEnabled(), true);
  console.log("PASS registration transport failure stays in the final form step and re-enables submit");

  await page.goto(`${base}/forgot-password`, { waitUntil: "networkidle" });
  await page.locator("#email").fill("student@example.test");
  await page.getByRole("button", { name: "Send reset link" }).click();
  await page.getByText("We could not connect just now.", { exact: false }).waitFor();
  assert.equal(await page.getByRole("button", { name: "Send reset link" }).isEnabled(), true);
  console.log("PASS password-recovery transport failure stays in the form and re-enables submit");

  await page.goto(`${base}/auth/callback?code=isolated-invalid-code&type=signup`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Continue to your account" }).click();
  await page.waitForURL(`${base}/login?error=connection`);
  console.log("PASS callback transport failure returns to the safe login URL");

  await page.goto(`${base}/student/dashboard`, { waitUntil: "networkidle" });
  assert.equal(new URL(page.url()).pathname, "/login");
  assert.equal(new URL(page.url()).searchParams.get("next"), "/student/dashboard");
  console.log("PASS protected student route returns to login with a local safe next path");

  await page.goto(`${base}/login?next=https%3A%2F%2Fevil.example`, { waitUntil: "networkidle" });
  assert.equal(await page.locator('input[name="next"]').count(), 0);
  console.log("PASS external return URL is discarded");

  assert.deepEqual(pageErrors, []);
  console.log("PASS no browser page errors");
} finally {
  await browser.close();
}
