import "server-only";

import { redirect } from "next/navigation";

import { withAuthError } from "@/lib/auth/links";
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

export async function getOptionalAuth(): Promise<AuthenticatedUser | null> {
  const supabase = await createSupabaseServerClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return null;
  }

  const lookup = await resolveAppProfile(supabase, user);

  if (lookup.status !== "found") {
    return null;
  }

  return { user, profile: lookup.profile };
}

export async function requireUser(): Promise<AuthenticatedUser> {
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
}

export async function redirectIfAuthenticated(next?: string | null) {
  await redirectIfRecoverySession();

  const auth = await getOptionalAuth();

  if (!auth || !auth.profile.isActive) {
    return;
  }

  redirect(getPostAuthPath(auth.profile.role, next));
}
