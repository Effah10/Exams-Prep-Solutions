import "server-only";

import { cache } from "react";

import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import type { AuthenticatedUser } from "@/lib/auth/require-user";
import {
  canManageTeam,
  hasAdminPermission,
  hasContentDraftWrite,
  parseAdminAccess,
  type AdminAccess,
  type AdminPermission,
} from "@/lib/admin/permissions";
import { resolveAdminLanding } from "@/lib/admin/landing";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type AdminContext =
  | { state: "ok"; auth: AuthenticatedUser; access: AdminAccess }
  | { state: "unconfigured" | "suspended" | "unavailable"; auth: AuthenticatedUser; access: null }
  | { state: "denied" };

/**
 * Reads the caller's live membership on every request (deduplicated per render only).
 * Never cached across requests, so suspension and revocation apply immediately.
 */
export const getAdminContext = cache(async (): Promise<AdminContext> => {
  const auth = await requireAdmin();
  if (!isAdminAuth(auth)) {
    return { state: "denied" };
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_current_access");

  if (error) {
    return { state: "unavailable", auth, access: null };
  }

  const access = parseAdminAccess(data);
  if (!access.configured) {
    return { state: "unconfigured", auth, access: null };
  }

  if (access.status !== "active") {
    return { state: "suspended", auth, access: null };
  }

  return { state: "ok", auth, access };
});

type SessionClient = Awaited<ReturnType<typeof createSupabaseServerClient>>;

/** Post-sign-in destination from the session's live membership; never from request input alone. */
export async function adminLandingForSession(supabase: SessionClient, next: string | null | undefined) {
  const { data, error } = await supabase.rpc("admin_current_access");
  const parsed = error ? null : parseAdminAccess(data);
  const access = parsed && parsed.configured ? parsed : null;
  return resolveAdminLanding(next, access);
}

export type PermissionGate =
  | { ok: true; auth: AuthenticatedUser; access: AdminAccess }
  | { ok: false; reason: "denied" | "forbidden" };

export type AdminGatePermission = AdminPermission | "team" | "content.draftWrite";

export async function requireAdminPermission(permission: AdminGatePermission): Promise<PermissionGate> {
  const context = await getAdminContext();
  if (context.state !== "ok") {
    return { ok: false, reason: context.state === "denied" ? "denied" : "forbidden" };
  }

  const allowed =
    permission === "team"
      ? canManageTeam(context.access)
      : permission === "content.draftWrite"
        ? hasContentDraftWrite(context.access)
        : hasAdminPermission(context.access, permission);

  return allowed ? { ok: true, auth: context.auth, access: context.access } : { ok: false, reason: "forbidden" };
}
