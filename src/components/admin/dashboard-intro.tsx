import { getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/feedback/empty-state";

export async function AdminDashboardIntro() {
  const t = await getTranslations("admin.dashboard");

  return <EmptyState title={t("introTitle")} description={t("introBody")} />;
}
