import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminLoginForm } from "@/components/forms/admin-login-form";
import { BrandMark } from "@/components/layouts/brand-mark";
import { authErrorMessage } from "@/lib/auth/links";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath, getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Admin login",
};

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
  const notice = authErrorMessage(params.error === "inactive" ? "inactive" : undefined);
  const auth = await getOptionalAuth();

  if (auth?.profile.isActive && auth.profile.role === "admin") {
    redirect(getPostAuthPath("admin", nextPath));
  }

  const studentSession = Boolean(auth?.profile.isActive && auth.profile.role !== "admin");

  return (
    <div className="flex min-h-full flex-col bg-[linear-gradient(180deg,#eef6f4_0%,#f4f8f7_28%,#f4f8f7_100%)]">
      <header className="px-4 py-5">
        <BrandMark href={publicRoutes.home} />
      </header>
      <main id="main-content" tabIndex={-1} className="flex flex-1 items-start justify-center px-4 pb-12">
        <div className="w-full max-w-sm overflow-hidden rounded-xl border border-border bg-white shadow-[0_1px_2px_rgba(18,49,58,0.06)]">
          <div className="h-1 bg-sea-blue" aria-hidden="true" />
          <div className="p-6">
            <p className="text-sm font-medium text-sea-blue">Administration</p>
            <h1 className="mt-1 text-xl font-semibold text-foreground">Admin login</h1>
            <p className="mt-2 text-sm leading-6 text-muted">
              Sign in with your administrator email and password.
            </p>
            {studentSession ? (
              <div
                className="mt-4 rounded-lg border border-danger/30 bg-danger-soft px-3 py-2.5 text-sm leading-6 text-danger"
                role="alert"
              >
                This page is for administrators only. You are signed in with a student account.{" "}
                <Link href={authRoutes.login} className="font-medium underline">
                  Go to student login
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
          </div>
        </div>
      </main>
    </div>
  );
}
