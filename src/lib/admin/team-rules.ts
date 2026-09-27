/**
 * UI-side mirror of the migration 018 team rules. Only decides which controls
 * to offer; every change is re-authorised by the database functions.
 */
import {
  ADMIN_PERMISSION_GROUPS,
  ADMIN_PERMISSION_REGISTRY,
  ADMIN_PERMISSIONS,
  type AdminLevel,
  type AdminPermission,
  type AdminPermissionGroup,
} from "./permissions.ts";

export type TeamViewer = {
  userId: string;
  level: AdminLevel;
  teamId: string | null;
  permissions: AdminPermission[];
  delegable: AdminPermission[];
};

export type TeamRuleMember = {
  userId: string;
  level: AdminLevel;
  teamId: string | null;
  managerId: string | null;
  status: "active" | "suspended";
  permissions: AdminPermission[];
  delegable: AdminPermission[];
  effectivePermissions: AdminPermission[];
};

function isManagedSubordinate(viewer: TeamViewer, member: TeamRuleMember) {
  return (
    viewer.level === "client_admin" &&
    member.level === "sub_admin" &&
    member.managerId === viewer.userId &&
    member.teamId === viewer.teamId
  );
}

/** Permission grants can be edited for client and sub admins, never for super admins or yourself. */
export function canEditMemberAccess(viewer: TeamViewer, member: TeamRuleMember) {
  if (member.userId === viewer.userId || member.level === "super_admin") return false;
  if (viewer.level === "super_admin") return true;
  return isManagedSubordinate(viewer, member);
}

export function canChangeMemberStatus(viewer: TeamViewer, member: TeamRuleMember) {
  if (member.userId === viewer.userId) return false;
  if (viewer.level === "super_admin") return true;
  return isManagedSubordinate(viewer, member);
}

/** What a manager's sub admins may currently receive: delegable grants that are still effective. */
export function managerCeiling(manager: Pick<TeamRuleMember, "status" | "delegable" | "effectivePermissions"> | undefined) {
  if (!manager || manager.status !== "active") return [];
  return manager.delegable.filter((key) => manager.effectivePermissions.includes(key));
}

/**
 * Grant ceiling for a target, or null when unrestricted.
 * Super admins are unrestricted except for team sub admins, who stay under their manager.
 */
export function grantCeiling(
  viewer: TeamViewer,
  target: { level: AdminLevel; managerId: string | null },
  members: readonly TeamRuleMember[],
): AdminPermission[] | null {
  if (viewer.level === "client_admin") return [...viewer.delegable];
  if (target.level === "sub_admin" && target.managerId) {
    return managerCeiling(members.find((member) => member.userId === target.managerId));
  }
  return null;
}

export function canRevokeInvitation(viewer: TeamViewer, invitation: { managerId: string | null }) {
  if (viewer.level === "super_admin") return true;
  return viewer.level === "client_admin" && invitation.managerId === viewer.userId;
}

/** Counts per group, for the compact row summary. */
export function permissionSummary(level: AdminLevel, permissions: readonly AdminPermission[]) {
  if (level === "super_admin") return { all: true as const, groups: [] };
  const groups: { group: AdminPermissionGroup; count: number }[] = [];
  for (const group of ADMIN_PERMISSION_GROUPS) {
    const count = permissions.filter((key) => ADMIN_PERMISSION_REGISTRY[key].group === group).length;
    if (count > 0) groups.push({ group, count });
  }
  return { all: false as const, groups };
}

export function sameGrants(a: readonly AdminPermission[], b: readonly AdminPermission[]) {
  if (a.length !== b.length) return false;
  return ADMIN_PERMISSIONS.every((key) => a.includes(key) === b.includes(key));
}
