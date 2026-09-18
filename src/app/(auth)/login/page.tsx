import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AuthIntro } from "@/components/layouts/auth-shell";
import { LoginForm } from "@/components/forms/login-form";
import {
  hasDirtyAuthParams,
  normalizeAuthError,
  normalizeAuthNotice,
  noticeFromAuthError,
} from "@/lib/auth/links";
import { isErrorMessageCode } from "@/i18n/error-codes";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { getSafeRedirectPath } from "@/lib/auth/safe-redirect";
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
  const t = await getTranslations("auth.login");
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

  await redirectIfAuthenticated(nextPath);

  return (
    <>
      <AuthIntro eyebrow={t("eyebrow")} title={t("title")} lede={t("lede")} />
      <div className="mt-6">
        <LoginForm
          nextPath={nextPath}
          notice={noticeMessage}
          noticeVariant={
            notice === "confirmed"
              ? "success"
              : notice || error === "pkce" || error === "rate_limit" || error === "config"
                ? "info"
                : error
                  ? "error"
                  : undefined
          }
        />
      </div>
      <p className="mt-5 text-sm text-muted">
        {t("newStudent")}{" "}
        <Link href={authRoutes.register} className="font-medium text-sea-blue hover:underline">
          {t("createAccount")}
        </Link>
      </p>
    </>
  );
}
