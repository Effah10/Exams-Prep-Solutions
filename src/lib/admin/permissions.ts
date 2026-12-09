/**
 * Fixed admin permission registry. Mirrors public.admin_permission_registry in
 * migration 018; permissions.test.ts fails if the two drift apart.
 * The database is authoritative — these helpers only shape the UI and give
 * server actions an early, friendly rejection.
 */

export const ADMIN_LEVELS = ["super_admin", "client_admin", "sub_admin"] as const;
export type AdminLevel = (typeof ADMIN_LEVELS)[number];

export const ADMIN_MEMBER_STATUSES = ["active", "suspended"] as const;
export type AdminMemberStatus = (typeof ADMIN_MEMBER_STATUSES)[number];

export const ADMIN_PERMISSION_GROUPS = ["support", "students", "content", "payments", "administration"] as const;
export type AdminPermissionGroup = (typeof ADMIN_PERMISSION_GROUPS)[number];

type PermissionDefinition = {
  group: AdminPermissionGroup;
  requires: readonly AdminPermission[];
  delegable: boolean;
};

export const ADMIN_PERMISSIONS = [
  "support.view",
  "support.reply",
  "support.notes",
  "support.close",
  "students.view",
  "subscriptions.manage",
  "students.manage",
  "assessments.mark",
  "rankings.moderate",
  "content.view",
  "content.contribute",
  "content.edit",
  "content.delete",
  "content.publish",
  "payments.view",
  "audit.view",
  "team.manage",
] as const;
export type AdminPermission = (typeof ADMIN_PERMISSIONS)[number];

export const ADMIN_PERMISSION_REGISTRY: Record<AdminPermission, PermissionDefinition> = {
  "support.view": { group: "support", requires: [], delegable: true },
  "support.reply": { group: "support", requires: ["support.view"], delegable: true },
  "support.notes": { group: "support", requires: ["support.view"], delegable: true },
  "support.close": { group: "support", requires: ["support.view"], delegable: true },
  "students.view": { group: "students", requires: [], delegable: true },
  "subscriptions.manage": { group: "students", requires: ["students.view"], delegable: true },
  "students.manage": { group: "students", requires: ["students.view"], delegable: true },
  "assessments.mark": { group: "students", requires: ["students.view"], delegable: true },
  "rankings.moderate": { group: "students", requires: ["students.view"], delegable: true },
  "content.view": { group: "content", requires: [], delegable: true },
  "content.contribute": { group: "content", requires: ["content.view"], delegable: true },
  "content.edit": { group: "content", requires: ["content.view"], delegable: true },
  "content.delete": { group: "content", requires: ["content.edit"], delegable: true },
  "content.publish": { group: "content", requires: ["content.edit"], delegable: true },
  "payments.view": { group: "payments", requires: [], delegable: true },
  "audit.view": { group: "administration", requires: [], delegable: true },
  "team.manage": { group: "administration", requires: [], delegable: false },
};

export const ADMIN_PERMISSION_PRESETS = {
  supportAgent: ["support.view", "support.reply", "support.notes", "support.close"],
  contentContributor: ["content.view", "content.contribute"],
  contentEditor: ["content.view", "content.edit"],
  contentPublisher: ["content.view", "content.edit", "content.publish"],
} as const satisfies Record<string, readonly AdminPermission[]>;
export type AdminPermissionPreset = keyof typeof ADMIN_PERMISSION_PRESETS;

/** Import review, Question Bank drafts, and draft exam-paper writes. */
export function hasContentDraftWrite(access: Pick<AdminAccess, "permissions" | "status"> | null | undefined) {
  return hasAdminPermission(access, "content.edit") || hasAdminPermission(access, "content.contribute");
}

export function isAdminPermission(value: unknown): value is AdminPermission {
  return typeof value === "string" && (ADMIN_PERMISSIONS as readonly string[]).includes(value);
}

export function isAdminLevel(value: unknown): value is AdminLevel {
  return typeof value === "string" && (ADMIN_LEVELS as readonly string[]).includes(value);
}

/** Registry order, unknown values and duplicates removed. */
export function normalizePermissions(values: Iterable<unknown>): AdminPermission[] {
  const set = new Set<string>();
  for (const value of values) {
    if (isAdminPermission(value)) set.add(value);
  }
  return ADMIN_PERMISSIONS.filter((key) => set.has(key));
}

export function permissionsByGroup(group: AdminPermissionGroup): AdminPermission[] {
  return ADMIN_PERMISSIONS.filter((key) => ADMIN_PERMISSION_REGISTRY[key].group === group);
}

/** Adds every transitive requirement (used when a checkbox is ticked). */
export function withDependencies(values: Iterable<AdminPermission>): AdminPermission[] {
  const set = new Set<AdminPermission>(values);
  let changed = true;
  while (changed) {
    changed = false;
    for (const key of [...set]) {
      for (const required of ADMIN_PERMISSION_REGISTRY[key].requires) {
        if (!set.has(required)) {
          set.add(required);
          changed = true;
        }
      }
    }
  }
  return normalizePermissions(set);
}

/** Removes every permission that depends on a removed one (used when unticking). */
export function withoutDependents(values: Iterable<AdminPermission>, removed: AdminPermission): AdminPermission[] {
  const set = new Set<AdminPermission>(values);
  set.delete(removed);
  return prunePermissions(set);
}

/** Drops grants whose requirements are missing, repeating until stable. */
export function prunePermissions(values: Iterable<AdminPermission>): AdminPermission[] {
  let current = normalizePermissions(values);
  for (;;) {
    const next = current.filter((key) =>
      ADMIN_PERMISSION_REGISTRY[key].requires.every((required) => current.includes(required)),
    );
    if (next.length === current.length) return next;
    current = next;
  }
}

export type PermissionProblem =
  | "permission_dependency"
  | "permission_not_allowed_for_level"
  | "exceeds_delegation"
  | "permission_not_delegable"
  | "delegable_not_granted";

/** Mirrors the database checks so the editor can explain problems before saving. */
export function validateGrant(input: {
  level: AdminLevel;
  permissions: readonly AdminPermission[];
  delegable?: readonly AdminPermission[];
  ceiling?: readonly AdminPermission[] | null;
}): PermissionProblem | null {
  const permissions = normalizePermissions(input.permissions);
  const delegable = normalizePermissions(input.delegable ?? []);

  for (const key of permissions) {
    if (!ADMIN_PERMISSION_REGISTRY[key].requires.every((required) => permissions.includes(required))) {
      return "permission_dependency";
    }
  }

  if (input.level === "super_admin" && permissions.length > 0) {
    return "permission_not_allowed_for_level";
  }

  if (input.level !== "client_admin" && permissions.includes("team.manage")) {
    return "permission_not_allowed_for_level";
  }

  if (input.ceiling && permissions.some((key) => !input.ceiling?.includes(key))) {
    return "exceeds_delegation";
  }

  if (delegable.length > 0) {
    if (input.level !== "client_admin") return "permission_not_delegable";
    if (delegable.some((key) => !ADMIN_PERMISSION_REGISTRY[key].delegable)) return "permission_not_delegable";
    if (delegable.some((key) => !permissions.includes(key))) return "delegable_not_granted";
  }

  return null;
}

/** Why a permission cannot be offered in the editor, or null when it can. */
export function permissionUnavailableReason(input: {
  permission: AdminPermission;
  targetLevel: AdminLevel;
  ceiling: readonly AdminPermission[] | null;
}): "level" | "ceiling" | null {
  if (input.permission === "team.manage" && input.targetLevel !== "client_admin") {
    return "level";
  }
  if (input.ceiling && !input.ceiling.includes(input.permission)) {
    return "ceiling";
  }
  return null;
}

/** Which presets fit completely inside a ceiling (null ceiling = unrestricted). */
export function availablePresets(ceiling: readonly AdminPermission[] | null): AdminPermissionPreset[] {
  return (Object.keys(ADMIN_PERMISSION_PRESETS) as AdminPermissionPreset[]).filter((preset) =>
    ADMIN_PERMISSION_PRESETS[preset].every((key) => !ceiling || ceiling.includes(key)),
  );
}

export type AdminAccess = {
  configured: true;
  level: AdminLevel;
  status: AdminMemberStatus;
  teamId: string | null;
  teamName: string | null;
  managerName: string | null;
  permissions: AdminPermission[];
  delegable: AdminPermission[];
};

export function hasAdminPermission(
  access: Pick<AdminAccess, "permissions" | "status"> | null | undefined,
  permission: AdminPermission,
) {
  return Boolean(access && access.status === "active" && access.permissions.includes(permission));
}

export function canManageTeam(access: Pick<AdminAccess, "level" | "permissions" | "status"> | null | undefined) {
  if (!access || access.status !== "active") return false;
  if (access.level === "super_admin") return true;
  return access.level === "client_admin" && access.permissions.includes("team.manage");
}

/** Admin levels a manager may create through invitations. */
export function creatableLevels(access: Pick<AdminAccess, "level" | "permissions" | "status">): AdminLevel[] {
  if (!canManageTeam(access)) return [];
  return access.level === "super_admin" ? ["client_admin", "sub_admin"] : ["sub_admin"];
}

/** Parses the jsonb returned by public.admin_current_access(). */
export function parseAdminAccess(raw: unknown): AdminAccess | { configured: false } {
  if (!raw || typeof raw !== "object") return { configured: false };
  const value = raw as Record<string, unknown>;
  if (value.configured !== true || !isAdminLevel(value.level)) return { configured: false };
  const status = value.status === "suspended" ? "suspended" : value.status === "active" ? "active" : null;
  if (!status) return { configured: false };

  return {
    configured: true,
    level: value.level,
    status,
    teamId: typeof value.teamId === "string" ? value.teamId : null,
    teamName: typeof value.teamName === "string" ? value.teamName : null,
    managerName: typeof value.managerName === "string" ? value.managerName : null,
    permissions: status === "active" && Array.isArray(value.permissions) ? normalizePermissions(value.permissions) : [],
    delegable: status === "active" && Array.isArray(value.delegable) ? normalizePermissions(value.delegable) : [],
  };
}
