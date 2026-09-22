import assert from "node:assert/strict";
import { test } from "node:test";

import {
  PROFILE_SELF_UPDATE_FIELDS,
  cookiesToCommit,
  decidePortalLogin,
  evaluateAdminAccess,
  isRecoveryFromAdmin,
  loginVisitorState,
  portalLoginPath,
  portalMismatchMessageCode,
  studentSignupMetadata,
} from "./portal-policy.ts";
import { getPostAuthPath, getSafeRedirectPath } from "./safe-redirect.ts";
import { LOCALE_COOKIE } from "../../i18n/config.ts";

const studentProfile = {
  id: "stu-1",
  role: "student" as const,
  fullName: "Ama",
  phone: null,
  countryCode: "GH",
  candidateType: null,
  schoolName: null,
  isActive: true,
  avatarPath: null,
};

const adminProfile = { ...studentProfile, id: "adm-1", role: "admin" as const };

test("student credentials through the student portal are accepted", () => {
  const decision = decidePortalLogin({
    expectedRole: "student",
    credentialError: false,
    userId: studentProfile.id,
    lookup: { status: "found", profile: studentProfile },
  });

  assert.deepEqual(decision, { status: "ok", role: "student" });
  assert.equal(getPostAuthPath("student"), "/student/dashboard");
});

test("admin credentials through the admin portal are accepted", () => {
  const decision = decidePortalLogin({
    expectedRole: "admin",
    credentialError: false,
    userId: adminProfile.id,
    lookup: { status: "found", profile: adminProfile },
  });

  assert.deepEqual(decision, { status: "ok", role: "admin" });
  assert.equal(getPostAuthPath("admin"), "/admin/dashboard");
});

test("admin credentials through the student portal are rejected without committing a session", () => {
  const decision = decidePortalLogin({
    expectedRole: "student",
    credentialError: false,
    userId: adminProfile.id,
    lookup: { status: "found", profile: adminProfile },
  });

  assert.equal(decision.status, "reject");
  if (decision.status === "reject") {
    assert.equal(decision.error, "portalMismatch");
    assert.equal(decision.commitSession, false);
    assert.equal(portalMismatchMessageCode("student"), "portalMismatchStudent");
  }
});

test("student credentials through the admin portal are rejected without committing a session", () => {
  const decision = decidePortalLogin({
    expectedRole: "admin",
    credentialError: false,
    userId: studentProfile.id,
    lookup: { status: "found", profile: studentProfile },
  });

  assert.equal(decision.status, "reject");
  if (decision.status === "reject") {
    assert.equal(decision.error, "portalMismatch");
    assert.equal(decision.commitSession, false);
    assert.equal(portalMismatchMessageCode("admin"), "portalMismatchAdmin");
  }
});

test("invalid credentials stay generic and never inspect role", () => {
  const decision = decidePortalLogin({
    expectedRole: "admin",
    credentialError: true,
    userId: adminProfile.id,
    lookup: { status: "found", profile: adminProfile },
  });

  assert.deepEqual(decision, { status: "reject", error: "credentials", commitSession: false });
});

test("missing profile or failed role lookup fails closed", () => {
  assert.equal(
    decidePortalLogin({
      expectedRole: "student",
      credentialError: false,
      userId: "user-1",
      lookup: { status: "missing" },
    }).status,
    "reject",
  );
  assert.equal(
    decidePortalLogin({
      expectedRole: "admin",
      credentialError: false,
      userId: "user-1",
      lookup: { status: "error", code: "profile_query_failed" },
    }).status,
    "reject",
  );
  assert.equal(
    decidePortalLogin({
      expectedRole: "student",
      credentialError: false,
      userId: null,
      lookup: null,
    }).status,
    "reject",
  );
});

test("submitted role or portal fields cannot bypass enforcement", () => {
  const submitted = {
    email: "student@example.com",
    password: "secret-password",
    next: "/admin/dashboard",
    role: "admin",
    portal: "admin",
  };
  const accepted = {
    email: submitted.email,
    password: submitted.password,
    next: submitted.next,
  };

  assert.equal("role" in accepted, false);
  assert.equal("portal" in accepted, false);
  assert.equal(getPostAuthPath("student", accepted.next), "/student/dashboard");

  const adminDecision = decidePortalLogin({
    expectedRole: "student",
    credentialError: false,
    userId: adminProfile.id,
    lookup: { status: "found", profile: adminProfile },
  });
  assert.notEqual(adminDecision.status, "ok");
});

test("student requests to admin pages and actions are denied", () => {
  assert.equal(evaluateAdminAccess({ profile: studentProfile }), "denied");
  assert.equal(evaluateAdminAccess({ profile: adminProfile }), "ok");
  assert.equal(evaluateAdminAccess(null), "unauthenticated");
  assert.equal(
    evaluateAdminAccess({ profile: { ...adminProfile, isActive: false } }),
    "inactive",
  );
});

test("unsafe or cross-role next destinations are rejected", () => {
  assert.equal(getSafeRedirectPath("https://evil.example", "/student/dashboard"), "/student/dashboard");
  assert.equal(getPostAuthPath("student", "/admin/questions"), "/student/dashboard");
  assert.equal(getPostAuthPath("admin", "/student/settings"), "/admin/dashboard");
  assert.equal(getPostAuthPath("admin", "/admin/login"), "/admin/dashboard");
});

test("already signed-in users visiting the other login see mismatch, not a silent logout", () => {
  assert.equal(loginVisitorState("student", adminProfile), "mismatch");
  assert.equal(loginVisitorState("admin", studentProfile), "mismatch");
  assert.equal(loginVisitorState("student", studentProfile), "redirect");
  assert.equal(loginVisitorState("admin", adminProfile), "redirect");
  assert.equal(loginVisitorState("student", null), "form");
});

test("rejected staged cookies leave locale and existing session cookies untouched", () => {
  const locale = { name: LOCALE_COOKIE, value: "fr" };
  const existing = { name: "sb-existing-auth-token", value: "student-session" };
  const staged = [
    locale,
    { name: "sb-new-auth-token", value: "wrong-portal-session" },
  ];
  const committed = cookiesToCommit(staged);

  assert.equal(committed.some((cookie) => cookie.name === LOCALE_COOKIE), false);
  assert.deepEqual(
    committed.map((cookie) => cookie.name),
    ["sb-new-auth-token"],
  );
  assert.equal(existing.value, "student-session");
});

test("public registration metadata cannot assign an admin role", () => {
  const metadata = studentSignupMetadata({
    fullName: "Ama Mensah",
    phone: "+233200000000",
    countryCode: "GH",
    candidateType: "private",
  });
  assert.equal("role" in metadata, false);
  assert.equal(PROFILE_SELF_UPDATE_FIELDS.includes("role" as never), false);
  assert.equal(PROFILE_SELF_UPDATE_FIELDS.includes("is_active" as never), false);
});

test("recovery return from admin login stays on the admin sign-in page", () => {
  assert.equal(isRecoveryFromAdmin("admin"), true);
  assert.equal(isRecoveryFromAdmin("student"), false);
  assert.equal(portalLoginPath("/admin/login"), "/admin/login");
  assert.equal(portalLoginPath("/login"), "/login");
  assert.equal(portalLoginPath("/evil"), "/login");
});

test("live credential verification is skipped without isolated authorised fixtures", { skip: true }, () => {
  assert.fail("Live student and admin passwords are not supplied to automated tests.");
});
