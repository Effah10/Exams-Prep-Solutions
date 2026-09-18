import { getTranslations } from "next-intl/server";

import { cn } from "@/utils/cn";

const styles = {
  draft: "bg-slate-100 text-slate-700",
  published: "bg-success-soft text-success",
  archived: "bg-sea-blue-soft text-sea-blue-dark",
  active: "bg-success-soft text-success",
  inactive: "bg-danger-soft text-danger",
} as const;

export async function StatusBadge({
  value,
}: {
  value: keyof typeof styles;
}) {
  const t = await getTranslations("admin.status");

  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", styles[value])}>
      {t(value)}
    </span>
  );
}
