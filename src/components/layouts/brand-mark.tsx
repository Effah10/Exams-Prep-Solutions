import Link from "next/link";

import { appConfig } from "@/lib/config";
import { cn } from "@/utils/cn";

type BrandMarkProps = {
  href?: string;
  compact?: boolean;
  inverse?: boolean;
  className?: string;
};

export function BrandMark({ href = "/", compact = false, inverse = false, className }: BrandMarkProps) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className={cn(
          "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-sm font-semibold tracking-wide",
          inverse ? "bg-light-green text-light-green-ink" : "bg-sea-blue text-white",
        )}
        title={appConfig.brandPlaceholder.note}
      >
        {appConfig.brandPlaceholder.label}
      </span>
      <span className={cn("min-w-0", compact && "sr-only sm:not-sr-only")}>
        <span
          className={cn(
            "block truncate text-sm font-semibold leading-5",
            inverse ? "text-white" : "text-foreground",
          )}
        >
          {compact ? appConfig.shortName : appConfig.name}
        </span>
        {!compact ? (
          <span className={cn("block text-xs", inverse ? "text-white/70" : "text-muted")}>
            {appConfig.organisation}
          </span>
        ) : null}
      </span>
    </>
  );

  if (!href) {
    return <div className={cn("flex items-center gap-2.5", className)}>{content}</div>;
  }

  return (
    <Link
      href={href}
      className={cn(
        "flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2",
        inverse ? "focus-visible:outline-white" : "focus-visible:outline-sea-blue",
        className,
      )}
    >
      {content}
    </Link>
  );
}
