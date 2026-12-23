"use client";

import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";

/** Red asterisk with a spoken "(required)" so the meaning is not carried by colour alone. */
export function RequiredMark() {
  const t = useTranslations("admin.requiredFields");
  return (
    <>
      <span className={common.requiredMark} aria-hidden="true">*</span>
      <span className={common.srOnly}>{t("required")}</span>
    </>
  );
}

export function OptionalMark() {
  const t = useTranslations("admin.requiredFields");
  return <span className={common.optionalMark}>{t("optional")}</span>;
}

export function RequiredLegend({ className }: { className?: string }) {
  const t = useTranslations("admin.requiredFields");
  return (
    <p className={className ?? common.requiredLegend} data-testid="required-legend">
      {t.rich("intro", { mark: (chunks) => <span className={common.requiredMark}>{chunks}</span> })}
    </p>
  );
}
