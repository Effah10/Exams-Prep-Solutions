import Link from "next/link";
import type { ReactNode } from "react";

import { cn } from "@/utils/cn";

const variants = {
  primary:
    "bg-sea-blue text-white hover:bg-sea-blue-dark focus-visible:outline-sea-blue",
  secondary:
    "border border-sea-blue bg-white text-sea-blue hover:bg-sea-blue/5 focus-visible:outline-sea-blue",
  ghost: "text-sea-blue hover:bg-sea-blue/5 focus-visible:outline-sea-blue",
  soft: "bg-light-green text-light-green-ink hover:bg-light-green/80 focus-visible:outline-light-green-ink",
} as const;

type ButtonProps = {
  href?: string;
  variant?: keyof typeof variants;
  children: ReactNode;
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
};

export function Button({
  href,
  variant = "primary",
  className,
  children,
  type = "button",
  disabled,
  onClick,
}: ButtonProps) {
  const classes = cn(
    "inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
    variants[variant],
    className,
  );

  if (href && !disabled) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }

  return (
    <button type={type} disabled={disabled} onClick={onClick} className={classes}>
      {children}
    </button>
  );
}
