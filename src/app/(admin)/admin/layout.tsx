import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";

import { AccessDenied } from "@/components/feedback/access-denied";
import { AdminSidebar } from "@/components/layouts/admin-sidebar";
import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import { studentRoutes } from "@/lib/constants/routes";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: ReactNode }) {
  const auth = await requireAdmin();

  if (!isAdminAuth(auth)) {
    const t = await getTranslations("admin");

    return (
      <AccessDenied
        title={t("onlyTitle")}
        description={t("onlyBody")}
        homeHref={studentRoutes.dashboard}
        homeLabel={t("goStudent")}
      />
    );
  }

  return (
    <div className="flex min-h-full flex-col bg-background lg:flex-row">
      <AdminSidebar fullName={auth.profile.fullName} />
      <main id="main-content" tabIndex={-1} className="w-full flex-1 px-4 py-6 lg:px-8">
        <div className="mx-auto w-full max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
