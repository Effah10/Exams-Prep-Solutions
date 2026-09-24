import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";

import { requireUser, type AuthenticatedUser } from "@/lib/auth/require-user";
import { adminRoutes } from "@/lib/constants/routes";

export const requireStudent = cache(async (): Promise<AuthenticatedUser> => {
  const auth = await requireUser();

  if (auth.profile.role !== "student") {
    redirect(adminRoutes.dashboard);
  }

  return auth;
});
