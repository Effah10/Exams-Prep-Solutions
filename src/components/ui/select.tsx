import type { SelectHTMLAttributes } from "react";

import { cn } from "@/utils/cn";

type SelectProps = SelectHTMLAttributes<HTMLSelectElement> & {
  invalid?: boolean;
};

export function Select({ className, invalid, children, ...props }: SelectProps) {
  return (
    <select
      {...props}
      aria-invalid={invalid || undefined}
      className={cn(
        "min-h-11 w-full rounded-lg border bg-white px-3 text-base text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-slate-50",
        invalid
          ? "border-danger focus-visible:outline-danger"
          : "border-border focus-visible:outline-sea-blue",
        className,
      )}
    >
      {children}
    </select>
  );
}
