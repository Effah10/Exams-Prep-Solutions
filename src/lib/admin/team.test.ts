import assert from "node:assert/strict";
import test from "node:test";

import { parseDashboardSummary } from "./dashboard-summary.ts";
import {
  canChangeMemberStatus,
  canEditMemberAccess,
  canRevokeInvitation,
  grantCeiling,
  managerCeiling,
  permissionSummary,
  sameGrants,
  type TeamRuleMember,
  type TeamViewer,
} from "./team-rules.ts";
import { acceptInviteSchema, inviteSchema, teamErrorCode } from "./team-validation.ts";

const TEAM = "00000000-0000-4000-8000-00000000c001";
const OTHER_TEAM = "00000000-0000-4000-8000-00000000c002";

const superViewer: TeamViewer = { userId: "s1", level: "super_admin", teamId: null, permissions: [], delegable: [] };
const clientViewer: TeamViewer = {
  userId: "c1",
  level: "client_admin",
  teamId: TEAM,
  permissions: ["support.view", "support.reply", "team.manage"],
  delegable: ["support.view", "support.reply"],
};

function member(partial: Partial<TeamRuleMember> & Pick<TeamRuleMember, "userId" | "level">): TeamRuleMember {
  return { teamId: null, managerId: null, status: "active", permissions: [], delegable: [], effectivePermissions: [], ...partial };
}

const otherSuper = member({ userId: "s2", level: "super_admin" });
const client = member({
  userId: "c1",
  level: "client_admin",
  teamId: TEAM,
  permissions: clientViewer.permissions,
  delegable: clientViewer.delegable,
  effectivePermissions: clientViewer.permissions,
});
const peerClient = member({ userId: "c2", level: "client_admin", teamId: OTHER_TEAM });
const ownSub = member({ userId: "u1", level: "sub_admin", teamId: TEAM, managerId: "c1" });
const foreignSub = member({ userId: "u2", level: "sub_admin", teamId: OTHER_TEAM, managerId: "c2" });

test("super admins manage everyone except themselves and never edit super admin grants", () => {
  assert.equal(canEditMemberAccess(superViewer, client), true);
  assert.equal(canEditMemberAccess(superViewer, otherSuper), false);
  assert.equal(canChangeMemberStatus(superViewer, otherSuper), true);
  assert.equal(canChangeMemberStatus(superViewer, member({ userId: "s1", level: "super_admin" })), false);
});

test("client admins only act on their own sub admins", () => {
  assert.equal(canEditMemberAccess(clientViewer, ownSub), true);
  assert.equal(canChangeMemberStatus(clientViewer, ownSub), true);
  for (const target of [client, peerClient, foreignSub, otherSuper]) {
    assert.equal(canEditMemberAccess(clientViewer, target), false, target.userId);
    assert.equal(canChangeMemberStatus(clientViewer, target), false, target.userId);
  }
  assert.equal(canRevokeInvitation(clientViewer, { managerId: "c1" }), true);
  assert.equal(canRevokeInvitation(clientViewer, { managerId: "c2" }), false);
});

test("grant ceilings follow the managing client admin's live delegation", () => {
  assert.deepEqual(grantCeiling(clientViewer, { level: "sub_admin", managerId: "c1" }, []), ["support.view", "support.reply"]);
  assert.equal(grantCeiling(superViewer, { level: "client_admin", managerId: null }, []), null);
  assert.equal(grantCeiling(superViewer, { level: "sub_admin", managerId: null }, []), null);
  assert.deepEqual(grantCeiling(superViewer, { level: "sub_admin", managerId: "c1" }, [client]), ["support.view", "support.reply"]);
  assert.deepEqual(managerCeiling({ ...client, status: "suspended" }), []);
  assert.deepEqual(managerCeiling({ ...client, effectivePermissions: ["support.view"] }), ["support.view"]);
  assert.deepEqual(managerCeiling(undefined), []);
});

test("permission summaries and grant comparison", () => {
  assert.deepEqual(permissionSummary("super_admin", []), { all: true, groups: [] });
  assert.deepEqual(permissionSummary("sub_admin", ["support.view", "support.reply", "content.view"]).groups, [
    { group: "support", count: 2 },
    { group: "content", count: 1 },
  ]);
  assert.equal(sameGrants(["support.view", "content.view"], ["content.view", "support.view"]), true);
  assert.equal(sameGrants(["support.view"], ["support.view", "support.reply"]), false);
});

test("invite validation normalises input and rejects unknown permissions and levels", () => {
  const ok = inviteSchema.safeParse({
    email: "  New.Person@Example.com ",
    fullName: "New Person",
    level: "sub_admin",
    teamId: "",
    managerId: "",
    permissions: ["support.reply", "support.view"],
    delegable: [],
  });
  assert.equal(ok.success, true);
  if (ok.success) {
    assert.equal(ok.data.email, "new.person@example.com");
    assert.deepEqual(ok.data.permissions, ["support.view", "support.reply"]);
    assert.equal(ok.data.teamId, null);
  }

  const unknown = inviteSchema.safeParse({ email: "a@b.co", fullName: "Ab", level: "sub_admin", permissions: ["payments.refund"], delegable: [] });
  assert.equal(unknown.success, false);

  const superLevel = inviteSchema.safeParse({ email: "a@b.co", fullName: "Ab", level: "super_admin", permissions: [], delegable: [] });
  assert.equal(superLevel.success, false);
});

test("invite acceptance requires a well-formed token and matching passwords", () => {
  const token = "A".repeat(43);
  assert.equal(acceptInviteSchema.safeParse({ token, password: "longenough", confirmPassword: "longenough" }).success, true);
  assert.equal(acceptInviteSchema.safeParse({ token: "short", password: "longenough", confirmPassword: "longenough" }).success, false);
  const mismatch = acceptInviteSchema.safeParse({ token, password: "longenough", confirmPassword: "different1" });
  assert.equal(mismatch.success, false);
  if (!mismatch.success) assert.equal(mismatch.error.issues[0]?.message, "passwordMismatch");
});

test("database error codes map exactly and never echo raw messages", () => {
  assert.equal(teamErrorCode({ message: "last_super_admin" }), "last_super_admin");
  assert.equal(teamErrorCode({ message: "invalid_team_name" }), "invalid_team_name");
  assert.equal(teamErrorCode({ message: "invalid_team" }), "invalid_team");
  assert.equal(teamErrorCode({ message: 'duplicate key value violates unique constraint "x"' }), "unknown");
  assert.equal(teamErrorCode(null), "unknown");
});

test("dashboard summary keeps absent blocks absent so hidden data stays hidden", () => {
  const supportOnly = parseDashboardSummary({
    awaitingStaffReply: 2,
    needsAttention: [{ id: "t1", reference: "EPS-T-1", subject: "Help", category: "technical", status: "open", priority: "high", waiting_since: "2026-09-27T10:00:00Z" }],
  });
  assert.equal(supportOnly.awaitingStaffReply, 2);
  assert.equal(supportOnly.needsAttention?.[0]?.waitingSince, "2026-09-27T10:00:00Z");
  assert.equal("registeredStudents" in supportOnly, false);
  assert.equal("activePaidSubscriptions" in supportOnly, false);
  assert.equal("recentActivity" in supportOnly, false);

  const zeros = parseDashboardSummary({ registeredStudents: 0, activePaidSubscriptions: "3", activeTrials: -1 });
  assert.equal(zeros.registeredStudents, 0);
  assert.equal(zeros.activePaidSubscriptions, 3);
  assert.equal(zeros.activeTrials, 0);
  assert.deepEqual(parseDashboardSummary(null), {});
});
