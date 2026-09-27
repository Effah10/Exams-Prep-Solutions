import { getSafeRedirectPath } from "../auth/safe-redirect.ts";
import { adminRoutes } from "../constants/routes.ts";
import { canOpenAdminRoute } from "./navigation.ts";
import type { AdminAccess } from "./permissions.ts";

/**
 * Where an admin lands after sign-in. `next` is kept only when it is a real admin page this
 * account may open right now; anything else (external, student, unknown, bare `/admin`,
 * unpermitted, or no active membership) lands on the dashboard.
 */
export function resolveAdminLanding(next: string | null | undefined, access: AdminAccess | null) {
  const safe = getSafeRedirectPath(next, "");
  if (!safe) return adminRoutes.dashboard;
  const path = safe.length > 1 ? safe.replace(/\/+$/, "") : safe;
  return canOpenAdminRoute(path, access) ? path : adminRoutes.dashboard;
}
