import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { LoginForm } from "@/components/forms/login-form";
import {
  authErrorMessage,
  authNoticeMessage,
  hasDirtyAuthParams,
  normalizeAuthError,
  normalizeAuthNotice,
  noticeFromAuthError,
} from "@/lib/auth/links";
import { redirectIfAuthenticated } from "@/lib/auth/require-user";
import { getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Log in",
};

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
      <p className="text-sm font-medium text-sea-blue">Welcome back</p>
      <h1 className="mt-1 text-xl font-semibold text-foreground">Log in</h1>
      <p className="mt-2 text-sm leading-6 text-muted">
        Use the email and password for your student or admin account.
      </p>
      <div className="mt-6">
        <LoginForm
          nextPath={nextPath}
          notice={notice ? authNoticeMessage(notice) : authErrorMessage(error) ?? authNoticeMessage(error)}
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
        New student?{" "}
        <Link href={authRoutes.register} className="font-medium text-sea-blue hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
