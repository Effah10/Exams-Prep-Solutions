import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { PortalMismatch } from "@/components/auth/portal-mismatch";
import { AdminLoginForm } from "@/components/forms/admin-login-form";
import { adminLandingForSession } from "@/lib/admin/access";
import { loginVisitorState } from "@/lib/auth/portal-policy";
import { getRecoverySessionUser } from "@/lib/auth/recovery-intent";
import { normalizeAuthNotice } from "@/lib/auth/links";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath, getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { adminRoutes, authRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminLogin") };
}

export const dynamic = "force-dynamic";

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    notice?: string;
  }>;
}) {
  const params = await searchParams;
  const nextPath = params.next ? getSafeRedirectPath(params.next, "") || undefined : undefined;
  const tErrors = await getTranslations("errors");
  const noticeCode = normalizeAuthNotice(params.notice);
  const notice =
    noticeCode && noticeCode !== "passwordUpdated"
      ? undefined
      : noticeCode === "passwordUpdated"
        ? tErrors("passwordUpdated")
        : params.error === "inactive"
          ? tErrors("inactive")
          : undefined;
  const auth = await getOptionalAuth();
  const visitor = loginVisitorState("admin", auth?.profile);
  const recovery = await getRecoverySessionUser();

  if (recovery.user) {
    redirect(authRoutes.resetPassword);
  }

  if (visitor === "redirect" && auth) {
    redirect(await adminLandingForSession(await createSupabaseServerClient(), nextPath));
  }

  return (
    <LoginExperience variant="admin">
      {visitor === "mismatch" && auth ? (
        <PortalMismatch
          namespace="auth.admin"
          dashboardHref={getPostAuthPath(auth.profile.role)}
          returnPath={adminRoutes.login}
        />
      ) : (
        <AdminLoginForm
          nextPath={nextPath}
          notice={notice}
          noticeVariant={noticeCode === "passwordUpdated" ? "success" : params.error ? "error" : "info"}
        />
      )}
    </LoginExperience>
  );
}
