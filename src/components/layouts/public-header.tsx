"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { BrandMark } from "@/components/layouts/brand-mark";
import { Button } from "@/components/ui/button";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";

const navItems = [
  { href: publicRoutes.home, label: "Home" },
  { href: `${publicRoutes.home}#subjects`, label: "Subjects" },
  { href: publicRoutes.pricing, label: "Pricing" },
  { href: publicRoutes.faq, label: "FAQ" },
  { href: publicRoutes.contact, label: "Contact" },
];

type PublicHeaderProps = {
  dashboardHref?: string;
};

export function PublicHeader({ dashboardHref }: PublicHeaderProps) {
  const [open, setOpen] = useState(false);

  return (
    <header className="border-b border-border bg-white">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4">
        <BrandMark compact />
        <nav aria-label="Primary" className="hidden items-center gap-6 md:flex">
          {navItems.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-foreground hover:text-sea-blue focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
            >
              {item.label}
            </Link>
          ))}
        </nav>
        <div className="hidden items-center gap-2 md:flex">
          {dashboardHref ? (
            <Button href={dashboardHref}>Go to dashboard</Button>
          ) : (
            <>
              <Button href={authRoutes.login} variant="ghost">
                Log in
              </Button>
              <Button href={authRoutes.register}>Start free trial</Button>
            </>
          )}
        </div>
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg text-foreground hover:bg-sea-blue-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue md:hidden"
          aria-expanded={open}
          aria-controls="public-mobile-nav"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        </button>
      </div>
      {open ? (
        <div id="public-mobile-nav" className="border-t border-border px-4 py-4 md:hidden">
          <nav aria-label="Mobile primary" className="flex flex-col gap-3">
            {navItems.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="min-h-11 rounded-lg px-2 py-2 text-sm font-medium text-foreground hover:bg-sea-blue-soft"
                onClick={() => setOpen(false)}
              >
                {item.label}
              </Link>
            ))}
            {dashboardHref ? (
              <Button href={dashboardHref} className="w-full">
                Go to dashboard
              </Button>
            ) : (
              <>
                <Button href={authRoutes.login} variant="secondary" className="w-full">
                  Log in
                </Button>
                <Button href={authRoutes.register} className="w-full">
                  Start free trial
                </Button>
              </>
            )}
          </nav>
        </div>
      ) : null}
    </header>
  );
}
