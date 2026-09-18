import { getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/feedback/empty-state";

export async function StudentDashboardIntro() {
  const t = await getTranslations("student.dashboard");

  return <EmptyState title={t("introTitle")} description={t("introBody")} />;
}
