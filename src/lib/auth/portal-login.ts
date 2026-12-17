import "server-only";

import { adminLandingForSession } from "@/lib/admin/access";
import { lookupProfile } from "@/lib/auth/profile";
import { decidePortalLogin, portalMismatchMessageCode } from "@/lib/auth/portal-policy";
import { clearRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { pathAfterAuth } from "@/lib/billing/pending-plan";
import { createStagedAuthClient } from "@/lib/auth/staged-session";
import { getAuthErrorMessage } from "@/lib/auth/errors";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import { captureAuthRequest } from "@/lib/auth/auth-request";
import type { AuthFormState } from "@/lib/validators/auth";
import type { UserRole } from "@/types";

export async function signInForPortal(input: {
  expectedRole: UserRole;
  email: string;
  password: string;
  next?: string;
}): Promise<AuthFormState | { redirectTo: string }> {
  const { supabase, commit, discard } = await createStagedAuthClient();
  const signin = await captureAuthRequest(() =>
    supabase.auth.signInWithPassword({
      email: input.email,
      password: input.password,
    }),
  );
  const error = signin.ok ? signin.value.error : signin.error;

  if (error) {
    discard();
    logAuthEvent("login_failed", { code: error.code ?? "login_failed" });
    return { error: getAuthErrorMessage(error) };
  }

  const currentUser = await captureAuthRequest(() => supabase.auth.getUser());
  if (!currentUser.ok) {
    discard();
    logAuthEvent("login_session_check_failed", { code: currentUser.error.code });
    return { error: getAuthErrorMessage(currentUser.error) };
  }
  const { user } = currentUser.value.data;

  const profileLookup = user
    ? await captureAuthRequest(() => lookupProfile(supabase, user.id))
    : null;
  if (profileLookup && !profileLookup.ok) {
    discard();
    logAuthEvent("login_profile_check_failed", { code: profileLookup.error.code });
    return { error: getAuthErrorMessage(profileLookup.error) };
  }
  const lookup = profileLookup?.value ?? null;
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
      : await pathAfterAuth(decision.role, input.next);

  commit();
  await clearRecoveryIntent();
  return { redirectTo };
}
