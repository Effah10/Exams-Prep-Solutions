import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminDashboardView } from "@/components/admin/admin-dashboard-view";
import { getAdminContext } from "@/lib/admin/access";
import { loadAdminDashboard } from "@/lib/admin/dashboard";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminOverview") };
}

export default async function AdminDashboardPage() {
  const context = await getAdminContext();
  if (context.state !== "ok") {
    return null;
  }

  const result = await loadAdminDashboard();

  return <AdminDashboardView access={context.access} result={result} now={new Date()} />;
}
