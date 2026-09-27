import "server-only";

import { adminLandingForSession } from "@/lib/admin/access";
import { lookupProfile } from "@/lib/auth/profile";
import { decidePortalLogin, portalMismatchMessageCode } from "@/lib/auth/portal-policy";
import { clearRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { createStagedAuthClient } from "@/lib/auth/staged-session";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import type { AuthFormState } from "@/lib/validators/auth";
import type { UserRole } from "@/types";

export async function signInForPortal(input: {
  expectedRole: UserRole;
  email: string;
  password: string;
  next?: string;
}): Promise<AuthFormState | { redirectTo: string }> {
  const { supabase, commit, discard } = await createStagedAuthClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: input.email,
    password: input.password,
  });

  if (error) {
    discard();
    logAuthEvent("login_failed", { code: error.code ?? "login_failed" });
    return { error: getAuthErrorMessage(error) };
  }

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const lookup = user ? await lookupProfile(supabase, user.id) : null;
  const decision = decidePortalLogin({
    expectedRole: input.expectedRole,
    credentialError: false,
    userId: user?.id ?? null,
    lookup,
  });

  if (decision.status === "reject") {
    discard();
    const error =
      decision.error === "portalMismatch"
        ? portalMismatchMessageCode(input.expectedRole)
        : decision.error;
    logAuthEvent("portal_login_rejected", { code: error });
    return { error };
  }

  const redirectTo =
    decision.role === "admin"
      ? await adminLandingForSession(supabase, input.next)
      : getPostAuthPath(decision.role, input.next);

  commit();
  await clearRecoveryIntent();
  return { redirectTo };
}
