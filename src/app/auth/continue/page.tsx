import { redirect } from "next/navigation";

import { hasRecoveryIntent } from "@/lib/auth/recovery-intent";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { withAuthNotice } from "@/lib/auth/links";
import { authRoutes } from "@/lib/constants/routes";

export default async function AuthContinuePage() {
  const recoveryIntent = await hasRecoveryIntent();

  if (recoveryIntent) {
    redirect(authRoutes.resetPassword);
  }

  const auth = await getOptionalAuth();

  if (!auth || !auth.profile.isActive) {
    redirect(withAuthNotice(authRoutes.login, "confirmed"));
  }

  redirect(getPostAuthPath(auth.profile.role));
}
