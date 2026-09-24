"use client";

import { useTranslations } from "next-intl";

import { LoadingState } from "@/components/feedback/loading-state";

/**
 * Client Suspense fallback for the shared branded loader.
 * Prefer `fullScreen={false}` inside persistent shells; full-screen is for
 * first paint / public route boundaries only — never for student-to-student nav.
 */
export function BrandLoadingFallback({ fullScreen = true }: { fullScreen?: boolean }) {
  const t = useTranslations("common");
  return (
    <LoadingState brandName={t("brandName")} tagline={t("tagline")} fullScreen={fullScreen} />
  );
}
