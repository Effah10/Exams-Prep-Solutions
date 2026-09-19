import "server-only";

import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { withAuthError } from "@/lib/auth/links";
import { evaluateAdminAccess } from "@/lib/auth/portal-policy";
import { getOptionalAuth, type AuthenticatedUser } from "@/lib/auth/require-user";
import { isAdminLoginPath } from "@/lib/auth/safe-redirect";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function requireAdmin(): Promise<AuthenticatedUser | { denied: true }> {
  const auth = await getOptionalAuth();
  const loginPath = await adminLoginPath();
  const access = evaluateAdminAccess(auth);

  if (access === "unauthenticated") {
    redirect(loginPath);
  }

  if (access === "inactive") {
    const supabase = await createSupabaseServerClient();
    await supabase.auth.signOut({ scope: "local" });
    redirect(withAuthError(loginPath, "inactive"));
  }

  if (access === "denied" || !auth) {
    return { denied: true };
  }

  return auth;
}

export function isAdminAuth(
  value: AuthenticatedUser | { denied: true },
): value is AuthenticatedUser {
  return !("denied" in value);
}

async function adminLoginPath() {
  const pathname = (await headers()).get("x-pathname") ?? "";

  if (pathname.startsWith("/admin") && !isAdminLoginPath(pathname)) {
    return `${adminRoutes.login}?next=${encodeURIComponent(pathname)}`;
  }

  return adminRoutes.login;
}
