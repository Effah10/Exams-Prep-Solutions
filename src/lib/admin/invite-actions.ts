"use server";

import { redirect } from "next/navigation";

import { completeInvitationAcceptance } from "@/lib/admin/invite-acceptance";
import { hashInvitationToken } from "@/lib/admin/invitation-token";
import { isAdminLevel, type AdminLevel } from "@/lib/admin/permissions";
import { acceptInviteSchema, type TeamErrorCode } from "@/lib/admin/team-validation";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import { signInForPortal } from "@/lib/auth/portal-login";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type InvitationPreview =
  | {
      state: "pending";
      email: string;
      fullName: string;
      level: AdminLevel;
      teamName: string | null;
      expiresAt: string;
    }
  | { state: "accepted" | "revoked" | "expired" | "invalid" | "unavailable" };

type InvitationRecord =
  | { state: "pending"; invitationId: string; preview: Extract<InvitationPreview, { state: "pending" }> }
  | { state: "accepted"; acceptedBy: string | null }
  | { state: "revoked" | "expired" | "invalid" | "unavailable" };

export type AcceptInviteState =
  | { status: "idle" }
  | { status: "error"; error: TeamErrorCode | "passwordMin" | "passwordMax" | "passwordMismatch" | "confirmPassword" }
  | { status: "signin"; email: string };

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

async function readInvitation(token: string): Promise<InvitationRecord> {
  if (!TOKEN_PATTERN.test(token)) return { state: "invalid" };

  const admin = createSupabaseAdminClient();
  const { data, error } = await admin.rpc("admin_invitation_preview", { p_token_hash: hashInvitationToken(token) });
  if (error) return { state: "unavailable" };

  const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
  if (!row) return { state: "invalid" };

  const state = row.state;
  if (state === "accepted") {
    return { state, acceptedBy: typeof row.accepted_by === "string" ? row.accepted_by : null };
  }
  if (state === "revoked" || state === "expired") return { state };
  if (
    state !== "pending" ||
    !isAdminLevel(row.level) ||
    typeof row.email !== "string" ||
    typeof row.invitation_id !== "string"
  ) {
    return { state: "invalid" };
  }

  return {
    state: "pending",
    invitationId: row.invitation_id,
    preview: {
      state: "pending",
      email: row.email,
      fullName: typeof row.full_name === "string" ? row.full_name : "",
      level: row.level,
      teamName: typeof row.team_name === "string" ? row.team_name : null,
      expiresAt: typeof row.expires_at === "string" ? row.expires_at : "",
    },
  };
}

/** The token arrives in the POST body (never a URL the server logs). */
export async function previewInvitationAction(token: string): Promise<InvitationPreview> {
  const record = await readInvitation(typeof token === "string" ? token : "");
  if (record.state === "pending") return record.preview;
  return { state: record.state };
}

export async function acceptInvitationAction(_previous: AcceptInviteState, formData: FormData): Promise<AcceptInviteState> {
  const read = (key: string) => {
    const value = formData.get(key);
    return typeof value === "string" ? value : "";
  };

  const parsed = acceptInviteSchema.safeParse({
    token: read("token"),
    password: read("password"),
    confirmPassword: read("confirmPassword"),
  });
  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message;
    if (message === "passwordMin" || message === "passwordMax" || message === "passwordMismatch" || message === "confirmPassword") {
      return { status: "error", error: message };
    }
    return { status: "error", error: "invitation_not_found" };
  }

  const { token, password } = parsed.data;
  const record = await readInvitation(token);
  if (record.state !== "pending") {
    const error: TeamErrorCode =
      record.state === "accepted"
        ? "invitation_used"
        : record.state === "revoked"
          ? "invitation_revoked"
          : record.state === "expired"
            ? "invitation_expired"
            : record.state === "unavailable"
              ? "unknown"
              : "invitation_not_found";
    return { status: "error", error };
  }

  const { preview, invitationId } = record;
  const tokenHash = hashInvitationToken(token);
  const admin = createSupabaseAdminClient();

  // Holding the token proves control of the invited mailbox. The account is
  // created for that exact address and stamped with the invitation in
  // app_metadata, which end users cannot set, so acceptance, retries and
  // cleanup only ever touch the account this flow created.
  const outcome = await completeInvitationAcceptance({
    async createAccount() {
      const { data, error } = await admin.auth.admin.createUser({
        email: preview.email,
        password,
        email_confirm: true,
        user_metadata: { full_name: preview.fullName },
        app_metadata: { admin_invitation_id: invitationId },
      });
      if (data.user) return { userId: data.user.id };
      return { error: error?.code === "email_exists" ? "email_exists" : "failed", code: error?.code };
    },
    async findRecoverableAccount() {
      const { data, error } = await admin.rpc("admin_invitation_account", { p_token_hash: tokenHash });
      if (error) return { ok: false };
      const row = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
      if (!row || row.recoverable !== true || typeof row.user_id !== "string") return { ok: true, userId: null };
      return { ok: true, userId: row.user_id };
    },
    async setPassword(userId) {
      const { error } = await admin.auth.admin.updateUserById(userId, { password });
      return !error;
    },
    async acceptInvitation(userId) {
      try {
        const { error } = await admin.rpc("admin_accept_invitation", { p_token_hash: tokenHash, p_user_id: userId });
        return error ? { ok: false, error } : { ok: true };
      } catch {
        return { ok: false, error: { message: "network" } };
      }
    },
    async acceptedBy() {
      const after = await readInvitation(token);
      return after.state === "accepted" ? after.acceptedBy : null;
    },
    async deleteAccount(userId) {
      const { error } = await admin.auth.admin.deleteUser(userId);
      if (error) logAuthEvent("admin_invite_cleanup_failed", { code: error.code ?? "unknown" });
    },
    log(event, code) {
      logAuthEvent(event, { code });
    },
  });

  if (!outcome.ok) {
    return { status: "error", error: outcome.error };
  }

  const signedIn = await signInForPortal({
    expectedRole: "admin",
    email: preview.email,
    password,
    next: adminRoutes.dashboard,
  });

  if ("redirectTo" in signedIn) {
    redirect(signedIn.redirectTo);
  }

  return { status: "signin", email: preview.email };
}
