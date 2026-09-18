import { getTranslations } from "next-intl/server";

import { LoadingState } from "@/components/feedback/loading-state";

export default async function Loading() {
  const t = await getTranslations("common");

  return (
    <main id="main-content" tabIndex={-1}>
      <LoadingState label={t("loading")} />
    </main>
  );
}
