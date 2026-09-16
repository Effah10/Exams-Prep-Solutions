import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminLoginForm } from "@/components/forms/admin-login-form";
import { AuthIntro, AuthShell } from "@/components/layouts/auth-shell";
import { authErrorMessage } from "@/lib/auth/links";
import { getOptionalAuth } from "@/lib/auth/require-user";
import { getPostAuthPath, getSafeRedirectPath } from "@/lib/auth/safe-redirect";
import { authRoutes } from "@/lib/constants/routes";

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
    <AuthShell width="sm">
      <AuthIntro
        eyebrow="Administration"
        title="Admin login"
        lede="Sign in with your administrator email and password."
      />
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
    </AuthShell>
  );
}
