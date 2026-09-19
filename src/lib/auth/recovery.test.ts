import assert from "node:assert/strict";
import { test } from "node:test";

import {
  canResetPassword,
  isRecoveryEmailLink,
  parseRecoveryIntent,
  recoveryCallbackUrl,
  recoveryForgotPath,
  recoveryLoginPath,
  recoveryReturnLoginPath,
  recoverySessionRedirect,
  serializeRecoveryIntent,
} from "./recovery.ts";
import { forgotPasswordSchema, resetPasswordSchema } from "../validators/auth.ts";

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

test("reset password uses the shared password policy", () => {
  assert.equal(
    resetPasswordSchema.safeParse({ password: "short", confirmPassword: "short" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ password: "password1", confirmPassword: "password2" }).success,
    false,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ password: "password1", confirmPassword: "password1" }).success,
    true,
  );
  assert.equal(
    resetPasswordSchema.safeParse({ password: "a".repeat(73), confirmPassword: "a".repeat(73) }).success,
    false,
  );
});

test("live recovery email delivery is skipped without isolated fixtures", { skip: true }, () => {
  assert.fail("Live reset emails are not sent from automated tests.");
});

test("recovery callback URLs keep portal appearance on the redirect only", () => {
  assert.equal(
    recoveryCallbackUrl("https://exams-prep-solutions.vercel.app", "student"),
    "https://exams-prep-solutions.vercel.app/auth/callback?type=recovery",
  );
  assert.match(recoveryCallbackUrl("http://localhost:3000", "admin"), /from=admin/);
});
