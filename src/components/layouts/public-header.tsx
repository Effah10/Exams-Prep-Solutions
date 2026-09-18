"use client";

import { Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import { Button } from "@/components/ui/button";
import chrome from "@/components/layouts/public-site.module.css";
import { authRoutes, publicRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type PublicHeaderProps = {
  dashboardHref?: string;
};

export function PublicHeader({ dashboardHref }: PublicHeaderProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const menuId = useId();
  const t = useTranslations("nav");
  const tA11y = useTranslations("a11y");

  const navItems = [
    { href: publicRoutes.home, label: t("home") },
    { href: publicRoutes.howItWorks, label: t("howItWorks") },
    { href: publicRoutes.subjects, label: t("subjects") },
    { href: publicRoutes.pricing, label: t("pricing") },
    { href: publicRoutes.faq, label: t("faq") },
    { href: publicRoutes.contact, label: t("contact") },
  ];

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
            aria-label={tA11y("homeLogo")}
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

          <nav aria-label={tA11y("primaryNav")} className={chrome.nav}>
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

          <div className={chrome.headerEnd}>
            <LanguageSwitcher variant="onDark" />
            <div className={chrome.headerActions}>
              {dashboardHref ? (
                <Button href={dashboardHref} variant="brandLight" shape="pill">
                  {t("dashboard")}
                </Button>
              ) : (
                <>
                  <Button href={authRoutes.login} variant="onDark" shape="pill">
                    {t("login")}
                  </Button>
                  <Button href={authRoutes.register} variant="brandLight" shape="pill">
                    {t("startTrial")}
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
              <span className="sr-only">{open ? tA11y("closeMenu") : tA11y("openMenu")}</span>
            </button>
          </div>
        </div>
      </div>

      {open ? (
        <div id={menuId} className={chrome.mobilePanel}>
          <nav aria-label={tA11y("mobileNav")} className={chrome.mobileNav}>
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
                  {t("dashboard")}
                </Button>
              ) : (
                <>
                  <Button href={authRoutes.login} variant="brandOutline" shape="pill" className="w-full">
                    {t("login")}
                  </Button>
                  <Button href={authRoutes.register} variant="brand" shape="pill" className="w-full">
                    {t("startTrial")}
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

function HeaderNavLink({
  item,
  pathname,
  className,
  activeClassName,
  onNavigate,
}: {
  item: { href: string; label: string };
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
