import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";

import { getAnonymousLoginPath, getSafeRedirectPath } from "../auth/safe-redirect.ts";
import { adminNavGroups, canSeeNavItem, ADMIN_NAV_ITEMS } from "./navigation.ts";
import {
  ADMIN_PERMISSIONS,
  ADMIN_PERMISSION_PRESETS,
  ADMIN_PERMISSION_REGISTRY,
  availablePresets,
  canManageTeam,
  creatableLevels,
  parseAdminAccess,
  permissionUnavailableReason,
  prunePermissions,
  validateGrant,
  withDependencies,
  withoutDependents,
  type AdminAccess,
} from "./permissions.ts";

const migration = [
  "20260927140000_018_admin_team_permissions.sql",
  "20261009100000_035_admin_student_access.sql",
  "20261009200000_039_admin_student_management.sql",
  "20261013145922_theory_assessment_marking.sql",
  "20261017120000_050_academic_rankings.sql",
  "20261017140000_051_ranking_overview.sql",
  "20261124140000_114_content_contribute_permission.sql",
  "20261209120000_157_content_delete_and_draft_reset.sql",
  "20261209133000_158_draft_reset_storage_paths_fix.sql",
  "20261209150000_159_draft_reset_safety.sql",
  "20261209160000_160_cleanup_shells_cross_uploader.sql",
]
  .map((file) => fs.readFileSync(path.join(process.cwd(), "supabase", "migrations", file), "utf8"))
  .join("\n");

function access(overrides: Partial<AdminAccess>): AdminAccess {
  return {
    configured: true,
    level: "sub_admin",
    status: "active",
    teamId: null,
    teamName: null,
    managerName: null,
    permissions: [],
    delegable: [],
    ...overrides,
  };
}

test("TypeScript registry matches the migration registry exactly", () => {
  const byKey = new Map<string, { key: string; requires: string[]; delegable: boolean; sortOrder: number }>();
  for (const [, key, requires, delegable, sortOrder] of migration.matchAll(
    /\('([a-z]+\.[a-z_]+)',\s*'\{([^}]*)\}',\s*(true|false),\s*(\d+)\)/g,
  )) {
    byKey.set(key, {
      key,
      requires: requires ? requires.split(",").map((value) => value.trim()) : [],
      delegable: delegable === "true",
      sortOrder: Number(sortOrder),
    });
  }
  for (const [, sortOrder, key] of migration.matchAll(
    /update\s+public\.admin_permission_registry\s+set\s+sort_order\s*=\s*(\d+)\s+where\s+key\s*=\s*'([a-z]+\.[a-z_]+)'/gi,
  )) {
    const row = byKey.get(key);
    if (row) row.sortOrder = Number(sortOrder);
  }
  const sql = [...byKey.values()].sort((a, b) => a.sortOrder - b.sortOrder);

  assert.deepEqual(sql.map((row) => row.key), [...ADMIN_PERMISSIONS]);
  for (const row of sql) {
    const definition = ADMIN_PERMISSION_REGISTRY[row.key as keyof typeof ADMIN_PERMISSION_REGISTRY];
    assert.deepEqual([...definition.requires], row.requires, row.key);
    assert.equal(definition.delegable, row.delegable, row.key);
  }
});

test("dependencies are added when ticking and dependents removed when unticking", () => {
  assert.deepEqual(withDependencies(["content.publish"]), ["content.view", "content.edit", "content.publish"]);
  assert.deepEqual(withDependencies(["content.delete"]), ["content.view", "content.edit", "content.delete"]);
  assert.deepEqual(withDependencies(["support.close"]), ["support.view", "support.close"]);
  assert.deepEqual(
    withoutDependents(["support.view", "support.reply", "support.notes"], "support.view"),
    [],
  );
  assert.deepEqual(withoutDependents(["content.view", "content.edit", "content.publish"], "content.edit"), ["content.view"]);
  assert.deepEqual(
    withoutDependents(["content.view", "content.edit", "content.delete", "content.publish"], "content.edit"),
    ["content.view"],
  );
  assert.deepEqual(prunePermissions(["support.reply", "content.view"]), ["content.view"]);
});

test("grant validation mirrors the database rules", () => {
  assert.equal(validateGrant({ level: "sub_admin", permissions: ["support.reply"] }), "permission_dependency");
  assert.equal(validateGrant({ level: "sub_admin", permissions: ["team.manage"] }), "permission_not_allowed_for_level");
  assert.equal(validateGrant({ level: "super_admin", permissions: ["support.view"] }), "permission_not_allowed_for_level");
  assert.equal(
    validateGrant({ level: "sub_admin", permissions: ["support.view", "content.view"], ceiling: ["support.view"] }),
    "exceeds_delegation",
  );
  assert.equal(
    validateGrant({ level: "client_admin", permissions: ["team.manage"], delegable: ["team.manage"] }),
    "permission_not_delegable",
  );
  assert.equal(
    validateGrant({ level: "client_admin", permissions: ["support.view"], delegable: ["content.view"] }),
    "delegable_not_granted",
  );
  assert.equal(validateGrant({ level: "sub_admin", permissions: ["support.view"], delegable: ["support.view"] }), "permission_not_delegable");
  assert.equal(
    validateGrant({ level: "client_admin", permissions: ["support.view", "team.manage"], delegable: ["support.view"] }),
    null,
  );
});

test("support agent preset is minimal", () => {
  const preset = ADMIN_PERMISSION_PRESETS.supportAgent;
  for (const forbidden of ["payments.view", "content.publish", "content.edit", "team.manage", "students.view", "audit.view"]) {
    assert.equal((preset as readonly string[]).includes(forbidden), false, forbidden);
  }
  assert.equal(validateGrant({ level: "sub_admin", permissions: [...preset] }), null);
});

test("content contributor preset is draft-only and excludes catalogue or publish", () => {
  const preset = ADMIN_PERMISSION_PRESETS.contentContributor;
  assert.deepEqual([...preset], ["content.view", "content.contribute"]);
  for (const forbidden of ["content.edit", "content.publish", "students.view", "payments.view", "team.manage", "audit.view"]) {
    assert.equal((preset as readonly string[]).includes(forbidden), false, forbidden);
  }
  assert.equal(validateGrant({ level: "sub_admin", permissions: [...preset] }), null);
});

test("presets and unavailable reasons respect the ceiling", () => {
  assert.deepEqual(availablePresets(["support.view", "support.reply", "support.notes", "support.close"]), ["supportAgent"]);
  assert.equal(availablePresets(null).length, Object.keys(ADMIN_PERMISSION_PRESETS).length);
  assert.equal(permissionUnavailableReason({ permission: "team.manage", targetLevel: "sub_admin", ceiling: null }), "level");
  assert.equal(permissionUnavailableReason({ permission: "payments.view", targetLevel: "sub_admin", ceiling: ["support.view"] }), "ceiling");
  assert.equal(permissionUnavailableReason({ permission: "support.view", targetLevel: "sub_admin", ceiling: ["support.view"] }), null);
});

test("team management and creatable levels per admin level", () => {
  assert.equal(canManageTeam(access({ level: "super_admin" })), true);
  assert.equal(canManageTeam(access({ level: "client_admin", permissions: ["team.manage"] })), true);
  assert.equal(canManageTeam(access({ level: "client_admin", permissions: [] })), false);
  assert.equal(canManageTeam(access({ level: "sub_admin", permissions: ["team.manage"] })), false);
  assert.equal(canManageTeam(access({ level: "super_admin", status: "suspended" })), false);
  assert.deepEqual(creatableLevels(access({ level: "super_admin" })), ["client_admin", "sub_admin"]);
  assert.deepEqual(creatableLevels(access({ level: "client_admin", permissions: ["team.manage"] })), ["sub_admin"]);
  assert.deepEqual(creatableLevels(access({ level: "sub_admin" })), []);
});

test("access parsing never trusts unknown values", () => {
  assert.deepEqual(parseAdminAccess(null), { configured: false });
  assert.deepEqual(parseAdminAccess({ configured: true, level: "root" }), { configured: false });
  const parsed = parseAdminAccess({
    configured: true,
    level: "sub_admin",
    status: "active",
    permissions: ["support.view", "finance.all", "support.view"],
    delegable: [],
  });
  assert.equal(parsed.configured, true);
  assert.deepEqual(parsed.configured && parsed.permissions, ["support.view"]);
  const suspended = parseAdminAccess({ configured: true, level: "client_admin", status: "suspended", permissions: ["support.view"] });
  assert.deepEqual(suspended.configured && suspended.permissions, []);
});

test("navigation only lists permitted destinations", () => {
  const support = access({ permissions: ["support.view", "support.reply"] });
  const ids = adminNavGroups(support).flatMap((group) => group.items.map((item) => item.id));
  assert.deepEqual(ids, ["dashboard", "support"]);

  const superIds = adminNavGroups(access({ level: "super_admin", permissions: [...ADMIN_PERMISSIONS] })).flatMap((group) =>
    group.items.map((item) => item.id),
  );
  assert.deepEqual(superIds, ADMIN_NAV_ITEMS.map((item) => item.id));

  const team = ADMIN_NAV_ITEMS.find((item) => item.id === "team")!;
  assert.equal(canSeeNavItem(team, access({ level: "sub_admin", permissions: ["team.manage"] })), false);
  assert.equal(canSeeNavItem(team, null), false);
});

test("invitation acceptance is reachable without a session and never a post-login target", () => {
  assert.equal(getAnonymousLoginPath("/admin/invite"), null);
  assert.equal(getAnonymousLoginPath("/admin/team"), "/admin/login");
  assert.equal(getSafeRedirectPath("/admin/invite", "/admin/dashboard"), "/admin/dashboard");
});
