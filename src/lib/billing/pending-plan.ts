import "server-only";

import { cookies } from "next/headers";

import { parsePaidPlanSlug } from "@/lib/billing/plans";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import type { UserRole } from "@/types";

export async function pathAfterAuth(role: UserRole, next?: string | null) {
  const fallback = getPostAuthPath(role, next);
  if (role !== "student") return fallback;
  if (next && fallback.includes("/student/plans")) return fallback;
  if (next && fallback !== "/student/dashboard") return fallback;
  const plan = parsePaidPlanSlug((await cookies()).get("eps_pending_plan")?.value);
  if (!plan) return fallback;
  return `/student/plans/review?plan=${plan}`;
}
