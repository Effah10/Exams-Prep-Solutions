import Link from "next/link";

import { appConfig } from "@/lib/config";
import { cn } from "@/utils/cn";

type BrandMarkProps = {
  href?: string;
  compact?: boolean;
  className?: string;
};

export function BrandMark({ href = "/", compact = false, className }: BrandMarkProps) {
  const content = (
    <>
      <span
        aria-hidden="true"
        className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-sea-blue text-sm font-semibold tracking-wide text-white"
        title={appConfig.brandPlaceholder.note}
      >
        {appConfig.brandPlaceholder.label}
      </span>
      <span className={cn("min-w-0", compact && "sr-only sm:not-sr-only")}>
        <span className="block truncate text-sm font-semibold leading-5 text-foreground">
          {compact ? appConfig.shortName : appConfig.name}
        </span>
        {!compact ? (
          <span className="block text-xs text-muted">{appConfig.organisation}</span>
        ) : null}
      </span>
    </>
  );

  if (!href) {
    return <div className={cn("flex items-center gap-2.5", className)}>{content}</div>;
  }

  return (
    <Link href={href} className={cn("flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue", className)}>
      {content}
    </Link>
  );
}
