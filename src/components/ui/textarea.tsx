import type { TextareaHTMLAttributes } from "react";

import { cn } from "@/utils/cn";

type TextareaProps = TextareaHTMLAttributes<HTMLTextAreaElement> & {
  invalid?: boolean;
};

export function Textarea({ className, invalid, ...props }: TextareaProps) {
  return (
    <textarea
      {...props}
      aria-invalid={invalid || undefined}
      className={cn(
        "min-h-32 w-full rounded-lg border bg-white px-3 py-2 text-base text-foreground placeholder:text-muted focus-visible:outline-2 focus-visible:outline-offset-2 disabled:bg-slate-50",
        invalid
          ? "border-danger focus-visible:outline-danger"
          : "border-border focus-visible:outline-sea-blue",
        className,
      )}
    />
  );
}
