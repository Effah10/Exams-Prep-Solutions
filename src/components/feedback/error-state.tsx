"use client";

import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";

type ErrorStateProps = {
  title?: string;
  description?: string;
  onRetry?: () => void;
  className?: string;
};

export function ErrorState({
  title,
  description,
  onRetry,
  className,
}: ErrorStateProps) {
  const t = useTranslations("common");

  return (
    <div className={cn("mx-auto max-w-md px-4 py-16 text-center", className)}>
      <h1 className="text-xl font-semibold text-foreground">{title ?? t("errorTitle")}</h1>
      <p className="mt-2 text-sm leading-6 text-muted">{description ?? t("errorDescription")}</p>
      {onRetry ? (
        <div className="mt-6">
          <Button type="button" onClick={onRetry}>
            {t("tryAgain")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
