import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminLoginForm } from "@/components/forms/admin-login-form";
import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath, getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";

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
  }>;
}) {
  const params = await searchParams;
  const nextPath = params.next ? getSafeRedirectPath(params.next, "") || undefined : undefined;
  const t = await getTranslations("auth.admin");
  const tErrors = await getTranslations("errors");
  const notice = params.error === "inactive" ? tErrors("inactive") : undefined;
  const auth = await getOptionalAuth();

  if (auth?.profile.isActive && auth.profile.role === "admin") {
    redirect(getPostAuthPath("admin", nextPath));
  }

  const studentSession = Boolean(auth?.profile.isActive && auth.profile.role !== "admin");

  return (
    <AuthShell width="sm">
      <AuthIntro eyebrow={t("eyebrow")} title={t("title")} lede={t("lede")} />
      {studentSession ? (
        <div
          className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm leading-6 text-danger"
          role="alert"
        >
          {t("studentSession")}{" "}
          <Link href={authRoutes.login} className="font-medium underline">
            {t("studentLogin")}
          </Link>
        </div>
      ) : null}
      <div className="mt-5">
        <AdminLoginForm
          nextPath={nextPath}
          notice={notice}
          noticeVariant={params.error ? "error" : "info"}
        />
      </div>
    </AuthShell>
  );
}
