import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/utils/cn";

const variants = {
  primary:
    "bg-sea-blue text-white hover:bg-sea-blue-dark focus-visible:outline-sea-blue",
  secondary:
    "border border-sea-blue bg-white text-sea-blue hover:bg-sea-blue-soft focus-visible:outline-sea-blue",
  ghost: "text-sea-blue hover:bg-sea-blue-soft focus-visible:outline-sea-blue",
  soft: "bg-light-green text-light-green-ink hover:bg-light-green/80 focus-visible:outline-light-green-ink",
  danger:
    "border border-danger bg-white text-danger hover:bg-danger-soft focus-visible:outline-danger",
} as const;

type ButtonProps = {
  href?: string;
  variant?: keyof typeof variants;
  children: ReactNode;
  className?: string;
  type?: ButtonHTMLAttributes<HTMLButtonElement>["type"];
  name?: string;
  value?: string;
  disabled?: boolean;
  pending?: boolean;
  onClick?: () => void;
};

export function Button({
  href,
  variant = "primary",
  className,
  children,
  type = "button",
  name,
  value,
  disabled,
  pending,
  onClick,
}: ButtonProps) {
  const isDisabled = disabled || pending;
  const classes = cn(
    "inline-flex min-h-11 items-center justify-center rounded-lg px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
    variants[variant],
    className,
  );

  if (href && !isDisabled) {
    return (
      <Link href={href} className={classes}>
        {children}
      </Link>
    );
  }

  return (
    <button
      type={type}
      name={name}
      value={value}
      disabled={isDisabled}
      aria-busy={pending}
      onClick={onClick}
      className={classes}
    >
      {pending ? "Please wait..." : children}
    </button>
  );
}
