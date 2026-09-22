"use client";

import { useTranslations } from "next-intl";

import { LoadingState } from "@/components/feedback/loading-state";

/** Client Suspense fallback that shows the shared branded loader. */
export function BrandLoadingFallback({ fullScreen = true }: { fullScreen?: boolean }) {
  const t = useTranslations("common");
  return (
    <LoadingState brandName={t("brandName")} tagline={t("tagline")} fullScreen={fullScreen} />
  );
}
