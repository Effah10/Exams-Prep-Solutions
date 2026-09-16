"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useState } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { Button } from "@/components/ui/button";
import chrome from "@/components/layouts/public-site.module.css";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const navItems = [
  { href: publicRoutes.home, label: "Home" },
  { href: publicRoutes.howItWorks, label: "How it works" },
  { href: publicRoutes.subjects, label: "Subjects" },
  { href: publicRoutes.pricing, label: "Pricing" },
  { href: publicRoutes.faq, label: "FAQs" },
  { href: publicRoutes.contact, label: "Contact" },
] as const;

type PublicHeaderProps = {
  dashboardHref?: string;
};

export function PublicHeader({ dashboardHref }: PublicHeaderProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();

  useEffect(() => {
    if (!open) {
      return;
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <header className={chrome.header}>
      <div className={chrome.headerBar}>
        <span className={chrome.brandSurface} aria-hidden="true">
          <svg
            className={chrome.brandCurve}
            viewBox="0 0 104 88"
            preserveAspectRatio="none"
            focusable="false"
            aria-hidden="true"
          >
            <path d="M0 0C20 0 40 18 52 44c12 26 32 44 52 44H0Z" fill="currentColor" />
          </svg>
        </span>
        <div className={chrome.headerInner}>
          <Link
            href={publicRoutes.home}
            onClick={() => setOpen(false)}
            className={chrome.logoLink}
            aria-label="Exam Prep Solutions"
          >
            <span className={chrome.logoCompact}>
              <BrandLogo href={null} variant="emblem" width={30} eager />
              <span className="text-[0.95rem] font-bold leading-tight tracking-tight text-[#01357B]">
                Exam Prep <span className="text-[#219653]">Solutions</span>
              </span>
            </span>
            <span className={chrome.logoFull}>
              <BrandLogo href={null} variant="horizontal" width={172} eager />
            </span>
          </Link>

          <nav aria-label="Primary" className={chrome.nav}>
            {navItems.map((item) => (
              <HeaderNavLink
                key={item.href}
                item={item}
                pathname={pathname}
                className={chrome.navLink}
                activeClassName={chrome.navLinkActive}
              />
            ))}
          </nav>

          <div className={chrome.headerActions}>
            {dashboardHref ? (
              <Button href={dashboardHref} variant="brandLight" shape="pill">
                Go to dashboard
              </Button>
            ) : (
              <>
                <Button href={authRoutes.login} variant="onDark" shape="pill">
                  Log in
                </Button>
                <Button href={authRoutes.register} variant="brandLight" shape="pill">
                  Start free trial
                </Button>
              </>
            )}
          </div>

          <button
            type="button"
            className={chrome.menuButton}
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
            <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
          </button>
        </div>
      </div>

      {open ? (
        <div id={menuId} className={chrome.mobilePanel}>
          <nav aria-label="Mobile primary" className={chrome.mobileNav}>
            {navItems.map((item) => (
              <HeaderNavLink
                key={item.href}
                item={item}
                pathname={pathname}
                onNavigate={() => setOpen(false)}
                className={chrome.mobileLink}
                activeClassName={chrome.mobileLinkActive}
              />
            ))}
            <div className={chrome.mobileActions}>
              {dashboardHref ? (
                <Button href={dashboardHref} variant="brand" shape="pill" className="w-full">
                  Go to dashboard
                </Button>
              ) : (
                <>
                  <Button href={authRoutes.login} variant="brandOutline" shape="pill" className="w-full">
                    Log in
                  </Button>
                  <Button href={authRoutes.register} variant="brand" shape="pill" className="w-full">
                    Start free trial
                  </Button>
                </>
              )}
            </div>
          </nav>
        </div>
      ) : null}
    </header>
  );
}

type NavItem = (typeof navItems)[number];

function HeaderNavLink({
  item,
  pathname,
  className,
  activeClassName,
  onNavigate,
}: {
  item: NavItem;
  pathname: string;
  className: string;
  activeClassName: string;
  onNavigate?: () => void;
}) {
  const isHome = item.href === publicRoutes.home;
  const isCurrent = isHome
    ? pathname === publicRoutes.home
    : pathname === item.href || pathname.startsWith(`${item.href}/`);

  return (
    <Link
      href={item.href}
      className={cn(className, isCurrent && activeClassName)}
      aria-current={isCurrent ? "page" : undefined}
      onClick={onNavigate}
    >
      {item.label}
    </Link>
  );
}
