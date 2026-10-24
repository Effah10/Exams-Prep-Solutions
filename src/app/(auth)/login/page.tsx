import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { LoginExperience } from "@/components/auth/login-experience";
import { PortalMismatch } from "@/components/auth/portal-mismatch";
import { LoginForm } from "@/components/forms/login-form";
import {
  hasDirtyAuthParams,
  normalizeAuthError,
  normalizeAuthNotice,
  noticeFromAuthError,
} from "@/lib/auth/links";
import { isErrorMessageCode } from "@/i18n/error-codes";
import { loginVisitorState } from "@/lib/auth/portal-policy";
import { getRecoverySessionUser } from "@/lib/auth/recovery-intent";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath, getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("login") };
}

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{
    next?: string;
    error?: string;
    error_code?: string;
    error_description?: string;
    notice?: string;
  }>;
}) {
  const params = await searchParams;
  const error = normalizeAuthError(params.error, params.error_code, params.error_description);
  const notice = normalizeAuthNotice(params.notice) ?? noticeFromAuthError(error);
  const nextPath = params.next ? getSafeRedirectPath(params.next, "") || undefined : undefined;
  const tErrors = await getTranslations("errors");
  const noticeCode = notice ?? error;
  const noticeMessage = isErrorMessageCode(noticeCode) ? tErrors(noticeCode) : undefined;

  if (hasDirtyAuthParams(params) || (error && notice && params.error !== "inactive")) {
    const clean = new URLSearchParams();
    if (notice) {
      clean.set("notice", notice);
    } else if (error) {
      clean.set("error", error);
    }
    if (nextPath) {
      clean.set("next", nextPath);
    }
    redirect(`${authRoutes.login}${clean.size ? `?${clean.toString()}` : ""}`);
  }

  const auth = await getOptionalAuth();
  const visitor = loginVisitorState("student", auth?.profile);
  const recovery = await getRecoverySessionUser();

  if (recovery.user) {
    redirect(authRoutes.resetPassword);
  }

  if (visitor === "redirect" && auth) {
    redirect(getPostAuthPath(auth.profile.role, nextPath));
  }

  return (
    <LoginExperience>
      {visitor === "mismatch" && auth ? (
        <PortalMismatch
          namespace="auth.login"
          dashboardHref={getPostAuthPath(auth.profile.role)}
          returnPath={authRoutes.login}
        />
      ) : (
        <LoginForm
          nextPath={nextPath}
          notice={noticeMessage}
          noticeVariant={
            notice === "confirmed" || notice === "passwordUpdated"
              ? "success"
              : notice || error === "pkce" || error === "rate_limit" || error === "config"
                ? "info"
                : error
                  ? "error"
                  : undefined
          }
        />
      )}
    </LoginExperience>
  );
}
