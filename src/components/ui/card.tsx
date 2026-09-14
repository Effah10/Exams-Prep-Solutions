import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

type CardProps = {
  children: ReactNode;
  className?: string;
  as?: "section" | "article" | "div";
};

export function Card({ children, className, as: Component = "section" }: CardProps) {
  return (
    <Component
      className={cn("rounded-xl border border-border bg-surface p-5 shadow-[0_1px_2px_rgba(18,49,58,0.06)]", className)}
    >
      {children}
    </Component>
  );
}
