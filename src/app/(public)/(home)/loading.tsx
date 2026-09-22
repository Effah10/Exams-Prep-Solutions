import { getTranslations } from "next-intl/server";

import { LoadingState } from "@/components/feedback/loading-state";

/**
 * Homepage route loader — same branded default as the rest of the app.
 */
export default async function HomeLoading() {
  const t = await getTranslations("common");

  return <LoadingState brandName={t("brandName")} tagline={t("tagline")} />;
}
