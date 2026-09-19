import { redirect } from "next/navigation";

import { hasRecoveryIntent } from "@/lib/auth/recovery-intent";
import { isRecoveryEmailLink } from "@/lib/auth/recovery";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath } from "@/lib/auth/safe-redirect";
import { withAuthNotice } from "@/lib/auth/links";
import { authRoutes } from "@/lib/constants/routes";

export default async function AuthContinuePage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; next?: string }>;
}) {
  const params = await searchParams;
  const recoveryIntent = await hasRecoveryIntent();
  const isRecovery = isRecoveryEmailLink({
    type: params.type,
    next: params.next,
    hasIntent: recoveryIntent,
  });

  if (isRecovery) {
    redirect(authRoutes.resetPassword);
  }

  const auth = await getOptionalAuth();

  if (!auth || !auth.profile.isActive) {
    redirect(withAuthNotice(authRoutes.login, "confirmed"));
  }

  redirect(getPostAuthPath(auth.profile.role));
}
