import type { InputHTMLAttributes } from "react";

import { cn } from "@/utils/cn";

type InputProps = InputHTMLAttributes<HTMLInputElement> & {
  invalid?: boolean;
};

export function Input({ className, invalid, ...props }: InputProps) {
  return (
    <input
      {...props}
      aria-invalid={invalid || undefined}
      className={cn(
        "min-h-11 w-full rounded-lg border bg-white px-3 text-base text-foreground placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-slate-50",
        invalid
          ? "border-danger focus-visible:outline-danger"
          : "border-border focus-visible:outline-sea-blue",
        className,
      )}
    />
  );
}
