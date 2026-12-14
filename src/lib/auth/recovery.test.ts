import assert from "node:assert/strict";
import { test } from "node:test";

import { readFileSync } from "node:fs";

import {
  PASSWORD_AUTH_MAX_BYTES,
  PASSWORD_SYMBOLS,
  passwordCharacterLength,
  passwordMeetsComposition,
  passwordRequirementStatus,
  passwordUtf8Bytes,
} from "./password-rules.ts";
import {
  PASSWORD_UPDATED_MAX_AGE_SECONDS,
  canResetPassword,
  hasFreshRecoveryLink,
  isRecoveryEmailLink,
  parseRecoveryIntent,
  passwordUpdatedCookieOptions,
  passwordUpdatedLoginDestination,
  passwordUpdatedRedirectLocation,
  passwordUpdatedRedirectOrigin,
  middlewareLoginRedirectLocation,
  trustedAppRedirectLocation,
  recoveryCallbackUrl,
  recoveryForgotPath,
  recoveryLoginBounce,
  recoveryLoginPath,
  recoveryReturnLoginPath,
  recoverySessionRedirect,
  resetPasswordView,
  serializeRecoveryIntent,
} from "./recovery.ts";
import { forgotPasswordSchema, loginSchema, resetPasswordSchema } from "../validators/auth.ts";

test("recovery intent cookies store portal appearance only", () => {
  assert.deepEqual(parseRecoveryIntent("1"), { portal: "student" });
  assert.deepEqual(parseRecoveryIntent(serializeRecoveryIntent("admin")), { portal: "admin" });
  assert.equal(parseRecoveryIntent("nope"), null);
  assert.equal(parseRecoveryIntent(""), null);
});

test("portal appearance chooses return links without assigning a role", () => {
  assert.equal(recoveryLoginPath("student"), "/login");
  assert.equal(recoveryLoginPath("admin"), "/admin/login");
  assert.equal(recoveryForgotPath("admin", "expired"), "/forgot-password?from=admin&error=expired");
  assert.equal(recoveryForgotPath("student"), "/forgot-password");
  assert.equal(
    recoveryCallbackUrl("http://localhost:3000", "admin"),
    "http://localhost:3000/auth/callback?type=recovery&from=admin",
  );
});

test("password update return path uses the profile role when known", () => {
  assert.equal(recoveryReturnLoginPath({ role: "admin", appearancePortal: "student" }), "/admin/login");
  assert.equal(recoveryReturnLoginPath({ role: "student", appearancePortal: "admin" }), "/login");
  assert.equal(recoveryReturnLoginPath({ appearancePortal: "admin" }), "/admin/login");
});

test("signup confirmation stays distinct from password recovery", () => {
  assert.equal(isRecoveryEmailLink({ type: "recovery", hasIntent: false }), true);
  assert.equal(isRecoveryEmailLink({ type: "signup", hasIntent: true }), false);
  assert.equal(isRecoveryEmailLink({ type: "email", hasIntent: true }), false);
  assert.equal(isRecoveryEmailLink({ type: "", next: "/reset-password", hasIntent: false }), true);
  assert.equal(isRecoveryEmailLink({ type: "", hasIntent: true }), true);
  assert.equal(isRecoveryEmailLink({ type: "", hasIntent: false }), false);
});

test("a query parameter alone never authorises a password change", () => {
  const query = { type: "recovery", code: "not-a-credential", token_hash: "also-not" };

  assert.equal(canResetPassword({ hasIntent: false, hasUser: false, query }), false);
  assert.equal(canResetPassword({ hasIntent: false, hasUser: true, query }), false);
  assert.equal(canResetPassword({ hasIntent: true, hasUser: false, query }), false);
  assert.equal(canResetPassword({ hasIntent: true, hasUser: true, query }), true);
});

test("a recovery session cannot open student or admin dashboards", () => {
  assert.equal(recoverySessionRedirect("/student/dashboard", true), "/reset-password");
  assert.equal(recoverySessionRedirect("/admin/subjects", true), "/reset-password");
  assert.equal(recoverySessionRedirect("/reset-password", true), null);
  assert.equal(recoverySessionRedirect("/forgot-password", true), null);
  assert.equal(recoverySessionRedirect("/auth/callback", true), null);
  assert.equal(recoverySessionRedirect("/login", true), null);
  assert.equal(recoverySessionRedirect("/admin/login", true), null);
  assert.equal(recoverySessionRedirect("/student/dashboard", false), null);
});

test("forgot-password email validation stays generic", () => {
  assert.equal(forgotPasswordSchema.safeParse({ email: "" }).success, false);
  assert.equal(forgotPasswordSchema.safeParse({ email: "not-an-email" }).success, false);
  assert.equal(forgotPasswordSchema.safeParse({ email: "ama@example.com" }).success, true);
});

const VALID_PASSWORD = "Abcdefghijklm1!";

test("reset password uses the shared composition policy", () => {
  const eleven = "Abcdefghi1!";
  const twelve = "Abcdefghij1!";
  assert.equal(passwordCharacterLength(eleven), 11);
  assert.equal(passwordCharacterLength(twelve), 12);
  assert.equal(resetPasswordSchema.safeParse({ password: eleven, confirmPassword: eleven }).success, false);
  assert.equal(passwordRequirementStatus(eleven, eleven).minLength, false);
  assert.equal(passwordRequirementStatus(eleven, eleven).matches, false);
  assert.equal(resetPasswordSchema.safeParse({ password: twelve, confirmPassword: twelve }).success, true);
  assert.equal(passwordRequirementStatus(twelve, twelve).matches, true);
  assert.equal(resetPasswordSchema.safeParse({ password: "short", confirmPassword: "short" }).success, false);
  assert.equal(
    resetPasswordSchema.safeParse({ password: VALID_PASSWORD, confirmPassword: "Abcdefghijklm1?" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ password: VALID_PASSWORD, confirmPassword: VALID_PASSWORD }).success,
    true,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ password: `${VALID_PASSWORD} `, confirmPassword: `${VALID_PASSWORD} ` }).success,
    true,
  );
  const tooManyBytes = "é".repeat(37);
  assert.equal(passwordCharacterLength(tooManyBytes) < 72, true);
  assert.equal(passwordUtf8Bytes(tooManyBytes) > PASSWORD_AUTH_MAX_BYTES, true);
  assert.equal(resetPasswordSchema.safeParse({ password: tooManyBytes, confirmPassword: tooManyBytes }).success, false);
});

test("mocked recovery completion stays successful after the reset session is gone", () => {
  assert.equal(resetPasswordView({ passwordUpdated: true, allowed: false }), "updated");
  assert.equal(resetPasswordView({ passwordUpdated: true, allowed: true }), "form");
  assert.equal(resetPasswordView({ passwordUpdated: true, allowed: false, freshLink: true }), "updated");
  assert.equal(resetPasswordView({ passwordUpdated: false, allowed: true }), "form");
  assert.equal(resetPasswordView({ passwordUpdated: false, allowed: false }), "missing");
  assert.equal(resetPasswordView({ passwordUpdated: false, allowed: false, freshLink: true }), "missing");
  assert.equal(hasFreshRecoveryLink({ code: "another-link" }), true);
  assert.equal(hasFreshRecoveryLink({}), false);
  assert.equal(canResetPassword({ hasIntent: false, hasUser: false }), false);
  assert.equal(passwordUpdatedLoginDestination(null), "/login");
  assert.equal(passwordUpdatedLoginDestination("student"), "/login?notice=passwordUpdated");
  assert.equal(passwordUpdatedLoginDestination("admin"), "/admin/login?notice=passwordUpdated");
  assert.equal(passwordUpdatedRedirectOrigin("https://examprepsolutions.com"), "https://examprepsolutions.com");
  assert.equal(passwordUpdatedRedirectOrigin("https://0.0.0.0:3000"), null);
  assert.equal(passwordUpdatedRedirectOrigin("http://0.0.0.0:3000/"), null);
  assert.equal(
    passwordUpdatedRedirectLocation("student", "https://examprepsolutions.com"),
    "https://examprepsolutions.com/login?notice=passwordUpdated",
  );
  assert.equal(passwordUpdatedRedirectLocation("student", "https://0.0.0.0:3000"), "/login?notice=passwordUpdated");
  assert.equal(passwordUpdatedRedirectLocation(null, null), "/login");
  assert.equal(trustedAppRedirectLocation("/reset-password", "https://examprepsolutions.com"), "https://examprepsolutions.com/reset-password");
  assert.equal(trustedAppRedirectLocation("/reset-password", "https://0.0.0.0:3000"), "/reset-password");
  assert.equal(
    middlewareLoginRedirectLocation("/login?next=%2Fstudent%2Fmock", "https://exams-prep-solutions.vercel.app", "localhost"),
    "/login?next=%2Fstudent%2Fmock",
  );
  assert.equal(
    middlewareLoginRedirectLocation("/login?next=%2Fstudent%2Fmock", "https://exams-prep-solutions.vercel.app", "127.0.0.1"),
    "/login?next=%2Fstudent%2Fmock",
  );
  assert.equal(
    middlewareLoginRedirectLocation("/login?next=%2Fstudent%2Fmock", "https://exams-prep-solutions.vercel.app", "exams-prep-solutions.vercel.app"),
    "https://exams-prep-solutions.vercel.app/login?next=%2Fstudent%2Fmock",
  );
  assert.equal(recoveryLoginBounce({ hasRecoveryUser: true, passwordUpdated: true }), null);
  assert.equal(recoveryLoginBounce({ hasRecoveryUser: false, passwordUpdated: true }), null);
  assert.equal(recoveryLoginBounce({ hasRecoveryUser: true, passwordUpdated: false }), "/reset-password");
});

test("the completion cookie expires quickly and never acts as a session", () => {
  const dev = passwordUpdatedCookieOptions("development");
  const live = passwordUpdatedCookieOptions("production");
  assert.equal(PASSWORD_UPDATED_MAX_AGE_SECONDS, 120);
  assert.equal(dev.maxAge, 120);
  assert.equal(dev.httpOnly, true);
  assert.equal(dev.sameSite, "lax");
  assert.equal(dev.path, "/");
  assert.equal(dev.secure, false);
  assert.equal(live.secure, true);
  assert.equal(canResetPassword({ hasIntent: false, hasUser: true }), false);
});

test("password requirements follow the composition policy without trimming or a character ceiling label", () => {
  const shortMatch = passwordRequirementStatus("short", "short");
  assert.equal(shortMatch.minLength, false);
  assert.equal(shortMatch.matches, false);
  const valid = passwordRequirementStatus(VALID_PASSWORD, VALID_PASSWORD);
  assert.equal(valid.minLength && valid.uppercase && valid.lowercase && valid.digit && valid.symbol && valid.matches, true);
  assert.equal(passwordRequirementStatus(VALID_PASSWORD, "Abcdefghijklm1?").matches, false);
  assert.equal(passwordRequirementStatus(` ${VALID_PASSWORD}`, ` ${VALID_PASSWORD}`).matches, true);
  assert.equal(passwordMeetsComposition("é".repeat(15)), false);
  assert.equal(passwordUtf8Bytes("😀".repeat(18)), PASSWORD_AUTH_MAX_BYTES);
  assert.equal(passwordUtf8Bytes("😀".repeat(19)) > PASSWORD_AUTH_MAX_BYTES, true);
  assert.equal(passwordRequirementStatus("😀".repeat(19), "😀".repeat(19)).withinAuthBytes, false);
  assert.equal(PASSWORD_SYMBOLS.includes("\\"), true);
  assert.equal(PASSWORD_SYMBOLS.includes(":"), true);
  assert.equal(loginSchema.safeParse({ email: "ama@example.com", password: "short" }).success, true);
});

const renderedSuccess = /<div\b[^>]*role="status"[^>]*>Your new password has been saved\. Sign in with your new password\.<\/div>/;
const renderedMissing = /<div\b[^>]*role="alert"[^>]*>This reset link is missing, expired, or already used\. Request another reset email\.<\/div>/;

test("rendered login pages do not write cookies", { skip: !process.env.PASSWORD_PAGE_BASE_URL }, async () => {
  const base = process.env.PASSWORD_PAGE_BASE_URL ?? "";

  async function body(path: string, init?: RequestInit) {
    const response = await fetch(new URL(path, base), { redirect: "manual", ...init });
    const text = await response.text();
    assert.equal(text.includes("Cookies can only be modified"), false, path);
    if (response.status === 200) {
      assert.equal(response.headers.get("set-cookie"), null, path);
    }
    return { response, text };
  }

  const student = await body("/login?notice=passwordUpdated");
  assert.equal(student.response.status, 200);
  assert.match(student.text, renderedSuccess);
  assert.equal(student.text.includes('id="password-requirements-label"'), false);
  const refreshed = await body("/login?notice=passwordUpdated");
  assert.equal(refreshed.response.status, 200);
  assert.match(refreshed.text, renderedSuccess);

  const admin = await body("/admin/login?notice=passwordUpdated");
  assert.equal(admin.response.status, 200);
  assert.match(admin.text, renderedSuccess);

  const plain = await body("/login");
  assert.equal(plain.response.status, 200);
  assert.equal(plain.text.includes('for="email"'), true);
  assert.doesNotMatch(plain.text, renderedSuccess);
  assert.equal(plain.text.includes('id="password-requirements-label"'), false);

  const missing = await body("/reset-password");
  assert.equal(missing.response.status, 200);
  assert.match(missing.text, renderedMissing);
  const expired = await body("/reset-password?error=access_denied&error_code=otp_expired");
  assert.equal(expired.response.status, 200);
  assert.match(expired.text, renderedMissing);

  function assertLoginLocation(location: string | null, path: string) {
    assert.ok(location);
    assert.equal(
      location === path || location === new URL(path, base).href || location.endsWith(path),
      true,
      `unexpected location ${location} for ${path}`,
    );
    assert.equal(location.includes("0.0.0.0"), false);
  }

  const bare = await body("/auth/password-updated");
  assert.equal(bare.response.status, 303);
  assertLoginLocation(bare.response.headers.get("location"), "/login");

  const studentCookie = await body("/auth/password-updated", {
    headers: { cookie: "eps_password_updated=student" },
  });
  assert.equal(studentCookie.response.status, 303);
  assertLoginLocation(studentCookie.response.headers.get("location"), "/login?notice=passwordUpdated");
  assert.match(studentCookie.response.headers.get("set-cookie") ?? "", /eps_password_updated=; Path=\/; Max-Age=0/);

  const adminCookie = await body("/auth/password-updated", {
    headers: { cookie: "eps_password_updated=admin" },
  });
  assertLoginLocation(adminCookie.response.headers.get("location"), "/admin/login?notice=passwordUpdated");
  assert.match(adminCookie.response.headers.get("set-cookie") ?? "", /Max-Age=0/);

  const forged = await body("/auth/password-updated", {
    headers: { cookie: "eps_password_updated=session" },
  });
  assertLoginLocation(forged.response.headers.get("location"), "/login");
  assert.equal(forged.response.headers.get("set-cookie"), null);

  // Proxy-style Host must never become the Location origin.
  const proxied = await body("/auth/password-updated", {
    headers: {
      cookie: "eps_password_updated=student",
      host: "0.0.0.0:3000",
      "x-forwarded-host": "0.0.0.0:3000",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(proxied.response.status, 303);
  assertLoginLocation(proxied.response.headers.get("location"), "/login?notice=passwordUpdated");
});

test("login pages do not write cookies while rendering", () => {
  const forbidden = ["consumePasswordUpdateForLogin", "clearRecoveryIntent", "clearPasswordUpdated", "signOut(", "cookies("];
  for (const file of ["src/app/(auth)/login/page.tsx", "src/app/(admin-auth)/admin/login/page.tsx"]) {
    const source = readFileSync(file, "utf8");
    for (const token of forbidden) {
      assert.equal(source.includes(token), false, `${file} contains ${token}`);
    }
  }
  const route = readFileSync("src/app/auth/password-updated/route.ts", "utf8");
  assert.equal(route.includes("clearPasswordUpdated"), true);
  assert.equal(route.includes("request.url"), false);
  assert.equal(route.includes("signOut"), false);
  const notice = readFileSync("src/components/auth/password-updated-notice.tsx", "utf8");
  // Confirmed success navigates to the public login path (relative / withAuthNotice), not a Host-derived URL.
  assert.equal(notice.includes("router.replace"), true);
  assert.equal(notice.includes("clearPasswordUpdatedAction"), true);
  assert.equal(notice.includes("withAuthNotice"), true);
  assert.equal(notice.includes("continueToSignIn"), true);
  assert.equal(notice.includes("request.url"), false);
});

test("live recovery email delivery is skipped without isolated fixtures", { skip: true }, () => {
  assert.fail("Live reset emails are not sent from automated tests.");
});

test("recovery callback URLs keep portal appearance on the redirect only", () => {
  assert.equal(
    recoveryCallbackUrl("https://examsprepsolutions.com", "student"),
    "https://examsprepsolutions.com/auth/callback?type=recovery",
  );
  assert.match(recoveryCallbackUrl("http://localhost:3000", "admin"), /from=admin/);
});
