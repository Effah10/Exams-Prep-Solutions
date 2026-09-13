import type { LabelHTMLAttributes } from "react";

import { cn } from "@/utils/cn";

type LabelProps = LabelHTMLAttributes<HTMLLabelElement>;

export function Label({ className, ...props }: LabelProps) {
  return (
    <label
      {...props}
      className={cn("mb-1.5 block text-sm font-medium text-foreground", className)}
    />
  );
}
