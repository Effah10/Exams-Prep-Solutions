import "server-only";

import { isAdminLevel, normalizePermissions, type AdminLevel, type AdminPermission } from "@/lib/admin/permissions";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TeamMember = {
  userId: string;
  fullName: string;
  email: string | null;
  level: AdminLevel;
  teamId: string | null;
  teamName: string | null;
  managerId: string | null;
  managerName: string | null;
  status: "active" | "suspended";
  permissions: AdminPermission[];
  delegable: AdminPermission[];
  effectivePermissions: AdminPermission[];
  updatedAt: string;
  createdAt: string;
};

export type TeamInvitation = {
  id: string;
  email: string;
  fullName: string;
  level: AdminLevel;
  teamId: string | null;
  teamName: string | null;
  managerId: string | null;
  managerName: string | null;
  permissions: AdminPermission[];
  createdAt: string;
  expiresAt: string;
  invitedByName: string | null;
};

export type TeamOption = { id: string; name: string; memberCount: number };

export type TeamDirectory = {
  members: TeamMember[];
  invitations: TeamInvitation[];
  teams: TeamOption[];
};

type Row = Record<string, unknown>;
const str = (value: unknown) => (typeof value === "string" ? value : null);
const perms = (value: unknown) => (Array.isArray(value) ? normalizePermissions(value) : []);

function toMember(row: Row): TeamMember | null {
  const userId = str(row.user_id);
  if (!userId || !isAdminLevel(row.level)) return null;
  return {
    userId,
    fullName: str(row.full_name) ?? "",
    email: str(row.email),
    level: row.level,
    teamId: str(row.team_id),
    teamName: str(row.team_name),
    managerId: str(row.manager_id),
    managerName: str(row.manager_name),
    status: row.status === "suspended" ? "suspended" : "active",
    permissions: perms(row.permissions),
    delegable: perms(row.delegable),
    effectivePermissions: perms(row.effective_permissions),
    updatedAt: str(row.updated_at) ?? "",
    createdAt: str(row.created_at) ?? "",
  };
}

function toInvitation(row: Row): TeamInvitation | null {
  const id = str(row.id);
  if (!id || !isAdminLevel(row.level)) return null;
  return {
    id,
    email: str(row.email) ?? "",
    fullName: str(row.full_name) ?? "",
    level: row.level,
    teamId: str(row.team_id),
    teamName: str(row.team_name),
    managerId: str(row.manager_id),
    managerName: str(row.manager_name),
    permissions: perms(row.permissions),
    createdAt: str(row.created_at) ?? "",
    expiresAt: str(row.expires_at) ?? "",
    invitedByName: str(row.invited_by_name),
  };
}

/** Every list is scoped and bounded inside the database functions. */
export async function loadTeamDirectory(): Promise<{ ok: true; data: TeamDirectory } | { ok: false }> {
  const supabase = await createSupabaseServerClient();
  const [members, invitations, teams] = await Promise.all([
    supabase.rpc("admin_team_directory"),
    supabase.rpc("admin_list_invitations"),
    supabase.rpc("admin_list_teams"),
  ]);

  if (members.error || invitations.error || teams.error) {
    return { ok: false };
  }

  return {
    ok: true,
    data: {
      members: ((members.data ?? []) as Row[]).map(toMember).filter((row): row is TeamMember => row !== null),
      invitations: ((invitations.data ?? []) as Row[])
        .map(toInvitation)
        .filter((row): row is TeamInvitation => row !== null),
      teams: ((teams.data ?? []) as Row[])
        .map((row) => {
          const id = str(row.id);
          return id ? { id, name: str(row.name) ?? "", memberCount: Number(row.member_count ?? 0) || 0 } : null;
        })
        .filter((row): row is TeamOption => row !== null),
    },
  };
}
