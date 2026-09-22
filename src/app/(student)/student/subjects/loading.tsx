import { getTranslations } from "next-intl/server";

import { LoadingState } from "@/components/feedback/loading-state";

export default async function StudentSubjectsLoading() {
  const t = await getTranslations("common");

  return <LoadingState brandName={t("brandName")} tagline={t("tagline")} />;
}
