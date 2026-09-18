"use client";

import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { LogoutButton } from "@/components/auth/logout-button";
import { BrandMark } from "@/components/layouts/brand-mark";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import { AppLink } from "@/components/ui/app-link";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type AdminSidebarProps = {
  fullName: string;
};

export function AdminSidebar({ fullName }: AdminSidebarProps) {
  const [open, setOpen] = useState(false);
  const t = useTranslations("admin");
  const tA11y = useTranslations("a11y");

  return (
    <>
      <header className="flex min-h-14 items-center justify-between gap-2 border-b border-border bg-white px-4 lg:hidden">
        <BrandMark href={adminRoutes.dashboard} compact />
        <div className="flex items-center gap-2">
          <LanguageSwitcher variant="onLight" />
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-sea-blue-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
            aria-expanded={open}
            aria-controls="admin-mobile-nav"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
            <span className="sr-only">{open ? tA11y("closeMenu") : tA11y("openMenu")}</span>
          </button>
        </div>
      </header>
      {open ? (
        <nav id="admin-mobile-nav" aria-label={tA11y("adminNav")} className="border-b border-border bg-white px-4 py-3 lg:hidden">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-sea-blue">{t("eyebrow")}</p>
          <p className="mb-3 text-sm text-muted">{fullName}</p>
          <AdminNavList />
          <div className="mt-3">
            <LogoutButton />
          </div>
        </nav>
      ) : null}
      <aside className="hidden w-64 shrink-0 border-r border-border bg-white lg:flex lg:flex-col">
        <div className="border-b border-border bg-[linear-gradient(180deg,#e6f3f6_0%,#ffffff_100%)] px-4 py-5">
          <BrandMark href={adminRoutes.dashboard} compact />
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-sea-blue">{t("eyebrow")}</p>
          <p className="mt-1 text-sm text-muted">{fullName}</p>
        </div>
        <nav aria-label={tA11y("adminNav")} className="flex-1 overflow-y-auto px-3 py-4">
          <AdminNavList />
        </nav>
        <div className="flex flex-col gap-2 border-t border-border px-3 py-3">
          <LanguageSwitcher variant="onLight" align="start" />
          <LogoutButton />
        </div>
      </aside>
    </>
  );
}

function AdminNavList() {
  const pathname = usePathname();
  const t = useTranslations("admin.nav");

  const adminItems = [
    { href: adminRoutes.dashboard, label: t("overview") },
    { href: adminRoutes.subjects, label: t("subjects") },
    { href: adminRoutes.topics, label: t("topics") },
    { href: adminRoutes.questions, label: t("questions") },
    { href: "/admin/exams", label: t("exams") },
    { href: "/admin/students", label: t("students") },
    { href: "/admin/subscriptions", label: t("subscriptions") },
    { href: "/admin/payments", label: t("payments") },
    { href: "/admin/reports", label: t("reports") },
    { href: "/admin/ai-usage", label: t("aiUsage") },
    { href: "/admin/support-tickets", label: t("support") },
    { href: "/admin/announcements", label: t("announcements") },
    { href: "/admin/faqs", label: t("faq") },
    { href: "/admin/settings", label: t("settings") },
  ];

  return (
    <ul className="space-y-1">
      {adminItems.map((item) => {
        const isCurrent =
          item.href === adminRoutes.dashboard
            ? pathname === item.href
            : pathname === item.href || pathname.startsWith(`${item.href}/`);

        return (
          <li key={item.href}>
            <AppLink
              href={item.href}
              className={cn(
                "flex min-h-10 items-center rounded-lg px-3 text-sm font-medium",
                isCurrent ? "bg-sea-blue text-white" : "text-foreground hover:bg-sea-blue-soft",
              )}
            >
              {item.label}
            </AppLink>
          </li>
        );
      })}
    </ul>
  );
}
