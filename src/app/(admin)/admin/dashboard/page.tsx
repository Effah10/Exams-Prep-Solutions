import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminDashboardView } from "@/components/admin/admin-dashboard-view";
import { getAdminContext } from "@/lib/admin/access";
import { loadAdminDashboard } from "@/lib/admin/dashboard";
import { adminScopeLabel } from "@/lib/admin/labels";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminOverview") };
}

export default async function AdminDashboardPage() {
  const context = await getAdminContext();
  if (context.state !== "ok") {
    return null;
  }

  const [result, tLevels] = await Promise.all([loadAdminDashboard(), getTranslations("admin.levels")]);
  const { access } = context;
  const roleLine = `${tLevels(access.level)} · ${adminScopeLabel(access, tLevels("tabtech"))}`;

  return (
    <AdminDashboardView
      fullName={context.auth.profile.fullName}
      roleLine={roleLine}
      access={access}
      result={result}
      now={new Date()}
    />
  );
}
