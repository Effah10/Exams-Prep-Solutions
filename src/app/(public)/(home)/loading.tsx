import { getTranslations } from "next-intl/server";

import { BrandSpinner } from "@/components/public/brand-spinner";

/**
 * Branded loader for the homepage only. Other public routes do not use this file.
 */
export default async function HomeLoading() {
  const t = await getTranslations("common");

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-[100] flex flex-col items-center justify-center gap-4 bg-[#f6f1e8] p-6"
    >
      <BrandSpinner size="lg" eager />
      <div className="flex flex-col items-center gap-1.5 text-center">
        <p className="m-0 text-xl font-extrabold tracking-tight text-[#01357b] sm:text-2xl">
          {t("brandName")}
        </p>
        <p className="m-0 text-sm font-semibold text-[#5b7a9c]">{t("tagline")}</p>
      </div>
    </div>
  );
}
