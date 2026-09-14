import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

const variants = {
  error: "border-danger/30 bg-danger-soft text-danger",
  success: "border-light-green-ink/20 bg-success-soft text-success",
  info: "border-sea-blue/20 bg-sea-blue-soft text-sea-blue-dark",
} as const;

type AlertProps = {
  children: ReactNode;
  variant?: keyof typeof variants;
  className?: string;
};

export function Alert({ children, variant = "info", className }: AlertProps) {
  return (
    <div
      role={variant === "error" ? "alert" : "status"}
      className={cn("rounded-lg border px-3 py-2.5 text-sm leading-6", variants[variant], className)}
    >
      {children}
    </div>
  );
}
