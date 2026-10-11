import assert from "node:assert/strict";
import { test } from "node:test";

import {
  getAnonymousLoginPath,
  getPostAuthPath,
  getSafeRedirectPath,
  isAdminLoginPath,
} from "./safe-redirect.ts";
import { normalizeAuthError, withAuthError } from "./links.ts";

test("rejects open redirects", () => {
  assert.equal(getSafeRedirectPath("https://evil.example", "/student/dashboard"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("//evil.example", "/student/dashboard"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("/\\evil.example", "/student/dashboard"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("/login", "/student/dashboard"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("/auth/callback", "/student/dashboard"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("/pricing", "/student/dashboard"), "/student/dashboard");
});

test("keeps in-app student and admin paths", () => {
  assert.equal(getSafeRedirectPath("/student/dashboard", "/x"), "/student/dashboard");
  assert.equal(getSafeRedirectPath("/admin/dashboard", "/x"), "/admin/dashboard");
});

test("does not treat admin login as a safe next path", () => {
  assert.equal(getSafeRedirectPath("/admin/login", "/admin/dashboard"), "/admin/dashboard");
  assert.equal(isAdminLoginPath("/admin/login"), true);
  assert.equal(isAdminLoginPath("/admin/login/"), true);
  assert.equal(isAdminLoginPath("/admin/dashboard"), false);
});

test("sends anonymous visitors to the matching login", () => {
  assert.equal(getAnonymousLoginPath("/admin/login"), null);
  assert.equal(getAnonymousLoginPath("/admin/dashboard"), "/admin/login");
  assert.equal(getAnonymousLoginPath("/admin/subjects"), "/admin/login");
  assert.equal(getAnonymousLoginPath("/student/dashboard"), "/login");
  assert.equal(getAnonymousLoginPath("/pricing"), null);
});

test("sends admins to admin home unless next is an admin path", () => {
  assert.equal(getPostAuthPath("admin"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/student/dashboard"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/subjects"), "/admin/subjects");
  assert.equal(getPostAuthPath("admin", "/admin/login"), "/admin/dashboard");
});

test("only real admin pages survive as an admin next path", () => {
  assert.equal(getPostAuthPath("admin", "/admin"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/adminxyz"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/not-a-page"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/invite"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/support/tickets/abc-123"), "/admin/support/tickets/abc-123");
});

test("never sends students to admin paths", () => {
  assert.equal(getPostAuthPath("student"), "/student/dashboard");
  assert.equal(getPostAuthPath("student", "/admin/dashboard"), "/student/dashboard");
  assert.equal(getPostAuthPath("student", "/student/settings"), "/student/settings");
});

test("auth callback transport failures stay on a safe local login URL", () => {
  assert.equal(normalizeAuthError("connection"), "connection");
  assert.equal(withAuthError("/login", "connection"), "/login?error=connection");
});
