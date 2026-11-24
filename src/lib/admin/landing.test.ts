import assert from "node:assert/strict";
import { test } from "node:test";

import { resolveAdminLanding } from "./landing.ts";
import { adminRouteRequirement, isKnownAdminRoute } from "./navigation.ts";
import type { AdminAccess, AdminPermission } from "./permissions.ts";

const DASHBOARD = "/admin/dashboard";

function access(overrides: Partial<AdminAccess> & { permissions?: AdminPermission[] } = {}): AdminAccess {
  return {
    configured: true,
    level: "sub_admin",
    status: "active",
    teamId: "team-1",
    teamName: "Team",
    managerName: null,
    permissions: [],
    delegable: [],
    ...overrides,
  };
}

const superAdmin = access({ level: "super_admin", permissions: ["support.view", "content.view", "content.edit", "audit.view"] });
const supportAgent = access({ permissions: ["support.view"] });

test("bare /admin and empty next land on the dashboard", () => {
  assert.equal(resolveAdminLanding("/admin", superAdmin), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/", superAdmin), DASHBOARD);
  assert.equal(resolveAdminLanding(undefined, superAdmin), DASHBOARD);
  assert.equal(resolveAdminLanding("", superAdmin), DASHBOARD);
});

test("keeps a permitted deep link", () => {
  assert.equal(resolveAdminLanding("/admin/support/tickets/7f3c", supportAgent), "/admin/support/tickets/7f3c");
  assert.equal(resolveAdminLanding("/admin/support", supportAgent), "/admin/support");
  assert.equal(resolveAdminLanding("/admin/team", superAdmin), "/admin/team");
  assert.equal(resolveAdminLanding("/admin/questions/new", superAdmin), "/admin/questions/new");
  assert.equal(resolveAdminLanding("/admin/subjects/", superAdmin), "/admin/subjects");
  assert.equal(resolveAdminLanding(encodeURIComponent("/admin/audit"), superAdmin), "/admin/audit");
});

test("drops deep links the account may not open", () => {
  assert.equal(resolveAdminLanding("/admin/team", supportAgent), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/audit", supportAgent), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/subjects", supportAgent), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/questions/new", access({ permissions: ["content.view"] })), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/team", access({ level: "client_admin", permissions: ["support.view"] })), DASHBOARD);
});

test("no active membership always lands on the dashboard", () => {
  assert.equal(resolveAdminLanding("/admin/support", null), DASHBOARD);
  assert.equal(resolveAdminLanding("/admin/support", access({ status: "suspended", permissions: ["support.view"] })), DASHBOARD);
});

test("rejects external, student, auth and unknown destinations", () => {
  for (const next of [
    "https://evil.example/admin/team",
    "//evil.example/admin",
    "/\\evil.example",
    "/admin/../student/dashboard",
    "/student/dashboard",
    "/admin/login",
    "/admin/invite",
    "/adminx",
    "/admin/unknown",
    "/admin/subjects/a/b",
    "javascript:alert(1)",
  ]) {
    assert.equal(resolveAdminLanding(next, superAdmin), DASHBOARD, next);
  }
});

test("route table mirrors each page's server gate", () => {
  assert.equal(adminRouteRequirement("/admin/dashboard"), null);
  assert.equal(adminRouteRequirement("/admin/topics/new"), "content.edit");
  assert.equal(adminRouteRequirement("/admin/topics/abc"), "content.edit");
  assert.equal(adminRouteRequirement("/admin/questions/new"), "content.draftWrite");
  assert.equal(adminRouteRequirement("/admin/questions/batch"), "content.draftWrite");
  assert.equal(adminRouteRequirement("/admin/questions/import"), "content.draftWrite");
  assert.equal(adminRouteRequirement("/admin/exam-papers/new"), "content.draftWrite");
  assert.equal(adminRouteRequirement("/admin/support/tickets/abc"), "support.view");
  assert.equal(adminRouteRequirement("/admin/team"), "team");
  assert.equal(adminRouteRequirement("/admin/audit"), "audit.view");
  assert.equal(adminRouteRequirement("/admin/tutor-sources"), "content.edit");
  assert.equal(adminRouteRequirement("/admin/tutor-sources/new"), "content.edit");
  assert.equal(adminRouteRequirement("/admin/tutor-sources/original/abc"), "content.edit");
  assert.equal(adminRouteRequirement("/admin/tutor-answer"), "content.edit");
  assert.equal(isKnownAdminRoute("/admin"), false);
  assert.equal(isKnownAdminRoute("/admin/support/tickets"), false);
});
