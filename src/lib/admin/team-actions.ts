"use server";

import { revalidatePath } from "next/cache";

import { requireAdminPermission } from "@/lib/admin/access";
import { deliverInvitation, invitationDeliveryMode } from "@/lib/admin/invitation-delivery";
import { createInvitationToken } from "@/lib/admin/invitation-token";
import {
  accessUpdateSchema,
  inviteSchema,
  revokeSchema,
  statusUpdateSchema,
  teamErrorCode,
  type TeamErrorCode,
} from "@/lib/admin/team-validation";
import { adminRoutes } from "@/lib/constants/routes";
import { getPublicEnv } from "@/lib/env";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type TeamActionResult = { ok: true } | { ok: false; error: TeamErrorCode };
export type InviteFormState = { status: "idle" } | { status: "sent"; email: string } | { status: "error"; error: TeamErrorCode };

const INVITATION_HOURS = 72;

function fail(error: TeamErrorCode): { ok: false; error: TeamErrorCode } {
  return { ok: false, error };
}

function strings(formData: FormData, key: string) {
  return formData.getAll(key).filter((value): value is string => typeof value === "string");
}

function text(formData: FormData, key: string) {
  const value = formData.get(key);
  return typeof value === "string" ? value : "";
}

export async function inviteAdminAction(_previous: InviteFormState, formData: FormData): Promise<InviteFormState> {
  const gate = await requireAdminPermission("team");
  if (!gate.ok) return { status: "error", error: "not_authorized" };

  const parsed = inviteSchema.safeParse({
    email: text(formData, "email"),
    fullName: text(formData, "fullName"),
    level: text(formData, "level"),
    teamId: text(formData, "teamId"),
    newTeamName: text(formData, "newTeamName"),
    managerId: text(formData, "managerId"),
    permissions: strings(formData, "permissions"),
    delegable: strings(formData, "delegable"),
  });
  if (!parsed.success) {
    const code = parsed.error.issues[0]?.message;
    return { status: "error", error: teamErrorCode({ message: code }) };
  }

  if (invitationDeliveryMode() === "none") {
    return { status: "error", error: "delivery_unavailable" };
  }

  const input = parsed.data;
  const supabase = await createSupabaseServerClient();

  let teamId = input.teamId;
  if (input.level === "client_admin" && input.newTeamName) {
    const created = await supabase.rpc("admin_create_team", { p_name: input.newTeamName });
    if (created.error) return { status: "error", error: teamErrorCode(created.error) };
    teamId = created.data as string;
  }

  const { token, tokenHash } = createInvitationToken();
  const invited = await supabase.rpc("admin_create_invitation", {
    p_email: input.email,
    p_full_name: input.fullName,
    p_level: input.level,
    p_team_id: teamId,
    p_manager_id: input.managerId,
    p_permissions: input.permissions,
    p_delegable: input.level === "client_admin" ? input.delegable : [],
    p_token_hash: tokenHash,
    p_expires_in_hours: INVITATION_HOURS,
  });
  if (invited.error) return { status: "error", error: teamErrorCode(invited.error) };

  // The token travels in the URL fragment so it never reaches server logs or Referer headers.
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/$/, "");
  const acceptUrl = `${appUrl}${adminRoutes.invite}#token=${token}`;
  const delivery = await deliverInvitation({
    email: input.email,
    fullName: input.fullName,
    acceptUrl,
    expiresAt: new Date(Date.now() + INVITATION_HOURS * 3_600_000).toISOString(),
    invitedBy: gate.auth.profile.fullName,
  }).catch(() => "failed" as const);

  if (delivery !== "sent") {
    // Revoke so a later Send invite creates a fresh pending invitation instead of hitting invitation_pending.
    await supabase.rpc("admin_revoke_invitation", { p_invitation_id: invited.data as string });
    return {
      status: "error",
      error: delivery === "unconfigured" ? "delivery_unavailable" : "delivery_failed",
    };
  }

  revalidatePath(adminRoutes.team);
  return { status: "sent", email: input.email };
}

export async function updateMemberAccessAction(input: {
  userId: string;
  permissions: string[];
  delegable: string[];
  expectedUpdatedAt: string;
}): Promise<TeamActionResult> {
  const gate = await requireAdminPermission("team");
  if (!gate.ok) return fail("not_authorized");

  const parsed = accessUpdateSchema.safeParse(input);
  if (!parsed.success) return fail(teamErrorCode({ message: parsed.error.issues[0]?.message }));

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_update_member_access", {
    p_user_id: parsed.data.userId,
    p_permissions: parsed.data.permissions,
    p_delegable: parsed.data.delegable,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error) return fail(teamErrorCode(error));

  revalidatePath(adminRoutes.team);
  return { ok: true };
}

export async function setMemberStatusAction(input: {
  userId: string;
  status: "active" | "suspended";
  expectedUpdatedAt: string;
}): Promise<TeamActionResult> {
  const gate = await requireAdminPermission("team");
  if (!gate.ok) return fail("not_authorized");

  const parsed = statusUpdateSchema.safeParse(input);
  if (!parsed.success) return fail("unknown");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_set_member_status", {
    p_user_id: parsed.data.userId,
    p_status: parsed.data.status,
    p_expected_updated_at: parsed.data.expectedUpdatedAt,
  });
  if (error) return fail(teamErrorCode(error));

  revalidatePath(adminRoutes.team);
  return { ok: true };
}

export async function revokeInvitationAction(input: { invitationId: string }): Promise<TeamActionResult> {
  const gate = await requireAdminPermission("team");
  if (!gate.ok) return fail("not_authorized");

  const parsed = revokeSchema.safeParse(input);
  if (!parsed.success) return fail("not_found");

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.rpc("admin_revoke_invitation", { p_invitation_id: parsed.data.invitationId });
  if (error) return fail(teamErrorCode(error));

  revalidatePath(adminRoutes.team);
  return { ok: true };
}
