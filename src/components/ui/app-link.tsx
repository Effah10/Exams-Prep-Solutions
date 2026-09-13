import Link from "next/link";
import type { ReactNode } from "react";

import { isImplementedRoute } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type AppLinkProps = {
  href: string;
  children: ReactNode;
  className?: string;
  upcomingClassName?: string;
};

export function AppLink({ href, children, className, upcomingClassName }: AppLinkProps) {
  if (isImplementedRoute(href)) {
    return (
      <Link href={href} className={className}>
        {children}
      </Link>
    );
  }

  return (
    <span
      className={cn("cursor-not-allowed opacity-60", upcomingClassName ?? className)}
      title="Available in a later stage"
    >
      {children}
    </span>
  );
}
