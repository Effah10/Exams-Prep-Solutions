import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";

import { cn } from "@/utils/cn";

const variants = {
  primary:
    "bg-sea-blue text-white hover:bg-sea-blue-dark focus-visible:outline-sea-blue",
  secondary:
    "border border-sea-blue bg-white text-sea-blue hover:bg-sea-blue-soft focus-visible:outline-sea-blue",
  ghost: "text-sea-blue hover:bg-sea-blue-soft focus-visible:outline-sea-blue",
  soft: "bg-light-green text-light-green-ink hover:bg-[#d8f3e2] focus-visible:outline-light-green-ink",
  inverse: "text-white hover:bg-white/10 focus-visible:outline-white",
  onDark:
    "border border-white/70 bg-transparent text-white hover:bg-white/10 focus-visible:outline-white",
  brand:
    "bg-[#01357B] text-white hover:bg-[#012a63] focus-visible:outline-[#01357B]",
  brandOutline:
    "border border-[#01357B] bg-transparent text-[#01357B] hover:bg-[#01357B]/8 focus-visible:outline-[#01357B]",
  brandLight:
    "bg-white text-[#01357B] hover:bg-[#f6f1e8] focus-visible:outline-white",
  danger:
    "border border-danger bg-white text-danger hover:bg-danger-soft focus-visible:outline-danger",
} as const;

type ButtonProps = {
  href?: string;
  variant?: keyof typeof variants;
  shape?: "default" | "pill";
  children: ReactNode;
  className?: string;
  type?: ButtonHTMLAttributes<HTMLButtonElement>["type"];
  name?: string;
  value?: string;
  disabled?: boolean;
  pending?: boolean;
  pendingLabel?: string;
  onClick?: () => void;
  "aria-label"?: string;
};

function Spinner() {
  return (
    <svg className="size-4 animate-spin" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" opacity="0.35" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function Button({
  href,
  variant = "primary",
  shape = "default",
  className,
  children,
  type = "button",
  name,
  value,
  disabled,
  pending,
  pendingLabel,
  onClick,
  "aria-label": ariaLabel,
}: ButtonProps) {
  const isDisabled = disabled || pending;
  const classes = cn(
    "inline-flex min-h-11 items-center justify-center gap-2 px-4 text-sm font-medium transition-[color,background-color,border-color,transform,box-shadow] duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-60",
    shape === "pill" ? "rounded-full" : "rounded-lg",
    variants[variant],
    className,
  );

  if (href && !isDisabled) {
    return (
      <Link href={href} className={classes} data-variant={variant} aria-label={ariaLabel}>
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
      data-variant={variant}
      aria-label={ariaLabel}
      className={classes}
    >
      {pending ? <Spinner /> : null}
      {pending ? pendingLabel ?? children : children}
    </button>
  );
}
