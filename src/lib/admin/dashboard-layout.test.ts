import assert from "node:assert/strict";
import { test } from "node:test";

import {
  contentStatus,
  dashboardMetrics,
  dashboardPrimaryAction,
  dashboardQuickActions,
  dashboardSections,
} from "./dashboard-layout.ts";
import { ADMIN_PERMISSIONS, type AdminAccess, type AdminPermission } from "./permissions.ts";

function access(level: AdminAccess["level"], permissions: AdminPermission[]): AdminAccess {
  return {
    configured: true,
    level,
    status: "active",
    teamId: level === "super_admin" ? null : "team-1",
    teamName: null,
    managerName: null,
    permissions,
    delegable: [],
  };
}

const superAdmin = access("super_admin", [...ADMIN_PERMISSIONS]);
const clientAdmin = access("client_admin", ["support.view", "content.view", "content.edit", "audit.view", "team.manage"]);
const supportAgent = access("sub_admin", ["support.view", "support.reply"]);

test("metrics cover only permitted figures", () => {
  const summary = { registeredStudents: 5, activePaidSubscriptions: 0, activeTrials: 0, publishedQuestions: 0, draftQuestions: 2, awaitingStaffReply: 0 };
  assert.deepEqual(
    dashboardMetrics(superAdmin, summary).map((m) => m.id),
    ["students", "paid", "published", "awaiting"],
  );
  assert.deepEqual(
    dashboardMetrics(supportAgent, summary).map((m) => m.id),
    ["awaiting"],
  );
  assert.deepEqual(
    dashboardMetrics(clientAdmin, summary).map((m) => m.id),
    ["published", "awaiting"],
  );
});

test("a genuine zero stays a value; a missing permitted figure is unavailable", () => {
  const [students, paid] = dashboardMetrics(superAdmin, { activePaidSubscriptions: 0, activeTrials: 0 });
  assert.deepEqual(students, { id: "students", state: "unavailable" });
  assert.deepEqual(paid, { id: "paid", state: "value", value: 0, secondary: 0 });
  assert.ok(dashboardMetrics(superAdmin, null).every((m) => m.state === "unavailable"));
});

test("sections follow permissions", () => {
  assert.deepEqual(dashboardSections(superAdmin), { attention: true, content: true, activity: true });
  assert.deepEqual(dashboardSections(supportAgent), { attention: true, content: false, activity: false });
});

test("primary action matches the strongest permitted task", () => {
  assert.equal(dashboardPrimaryAction(superAdmin), "addQuestion");
  assert.equal(dashboardPrimaryAction(supportAgent), "support");
  assert.equal(dashboardPrimaryAction(access("client_admin", ["team.manage"])), "team");
  assert.equal(dashboardPrimaryAction(access("sub_admin", ["audit.view"])), null);
});

test("quick actions skip panel links and unpermitted areas", () => {
  assert.deepEqual(dashboardQuickActions(superAdmin), ["addQuestion", "subjects", "team"]);
  assert.deepEqual(dashboardQuickActions(clientAdmin), ["addQuestion", "subjects", "team"]);
  assert.deepEqual(dashboardQuickActions(supportAgent), []);
  assert.deepEqual(dashboardQuickActions(access("sub_admin", ["content.view"])), ["subjects"]);
  assert.deepEqual(dashboardQuickActions(access("sub_admin", ["audit.view"])), []);
  assert.deepEqual(dashboardQuickActions(access("client_admin", ["team.manage"])), ["team"]);
});

test("content status is derived only from real counts", () => {
  assert.equal(contentStatus({ published: 0, drafts: 0 }), "empty");
  assert.equal(contentStatus({ published: 0, drafts: 3 }), "draftsOnly");
  assert.equal(contentStatus({ published: 2, drafts: 0 }), "live");
});
