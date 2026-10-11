import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { withAuthError } from "@/lib/auth/links";
import { captureAuthRequest } from "@/lib/auth/auth-request";
import { logAuthEvent } from "@/lib/auth/diagnostics";
import { resolveAppProfile, type AuthProfile } from "@/lib/auth/profile";
import { redirectIfRecoverySession } from "@/lib/auth/recovery-intent";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { User } from "@supabase/supabase-js";

export type AuthenticatedUser = {
  user: User;
  profile: AuthProfile;
};

/**
 * Deduplicated within a single RSC request so layout + page do not double-hit Auth/DB.
 * Never cross-request cache — private profile data must stay per-user/per-request.
 */
export const getOptionalAuth = cache(async (): Promise<AuthenticatedUser | null> => {
  const supabase = await createSupabaseServerClient();
  const currentUser = await captureAuthRequest(() => supabase.auth.getUser());
  if (!currentUser.ok) {
    logAuthEvent("session_lookup_failed", { code: currentUser.error.code });
    return null;
  }
  const { user } = currentUser.value.data;

  if (!user) {
    return null;
  }

  const profileLookup = await captureAuthRequest(() => resolveAppProfile(supabase, user));
  if (!profileLookup.ok) {
    logAuthEvent("session_profile_failed", { code: profileLookup.error.code });
    return null;
  }
  const lookup = profileLookup.value;

  if (lookup.status !== "found") {
    return null;
  }

  return { user, profile: lookup.profile };
});

export const requireUser = cache(async (): Promise<AuthenticatedUser> => {
  const auth = await getOptionalAuth();

  if (!auth) {
    redirect(authRoutes.login);
  }

  if (!auth.profile.isActive) {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut();
    redirect(withAuthError(authRoutes.login, "inactive"));
  }

  return auth;
});

export async function redirectIfAuthenticated(next?: string | null) {
  await redirectIfRecoverySession();

  const auth = await getOptionalAuth();

  if (!auth || !auth.profile.isActive) {
    return;
  }

  redirect(getPostAuthPath(auth.profile.role, next));
}
