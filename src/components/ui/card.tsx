import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

type CardProps = {
  children: ReactNode;
  className?: string;
  as?: "section" | "article" | "div";
};

export function Card({ children, className, as: Component = "section" }: CardProps) {
  return (
    <Component className={cn("rounded-xl border border-border bg-surface p-5 shadow-sm", className)}>
      {children}
    </Component>
  );
}
