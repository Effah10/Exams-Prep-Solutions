"use client";

import { BookOpen, ClipboardList, Home, Menu, Settings, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";

import { LogoutButton } from "@/components/auth/logout-button";
import { BrandMark } from "@/components/layouts/brand-mark";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import { AppLink } from "@/components/ui/app-link";
import { studentRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type StudentNavProps = {
  fullName: string;
};

export function StudentNav({ fullName }: StudentNavProps) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const t = useTranslations("student.nav");
  const tA11y = useTranslations("a11y");

  const desktopItems = [
    { href: studentRoutes.dashboard, label: t("dashboard") },
    { href: "/student/subjects", label: t("subjects") },
    { href: "/student/exams", label: t("exams") },
    { href: "/student/history", label: t("history") },
    { href: "/student/progress", label: t("progress") },
    { href: "/student/ai-tutor", label: t("aiTutor") },
    { href: "/student/subscription", label: t("subscription") },
    { href: "/student/support", label: t("support") },
    { href: studentRoutes.settings, label: t("settings") },
  ];

  const mobileItems = [
    { href: studentRoutes.dashboard, label: t("home"), icon: Home },
    { href: "/student/subjects", label: t("subjects"), icon: BookOpen },
    { href: "/student/exams", label: t("examsShort"), icon: ClipboardList },
    { href: studentRoutes.settings, label: t("settings"), icon: Settings },
  ];

  return (
    <>
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <BrandMark href={studentRoutes.dashboard} compact />
          <nav aria-label={tA11y("studentNav")} className="hidden items-center gap-4 lg:flex">
            {desktopItems.map((item) => (
              <AppLink
                key={item.href}
                href={item.href}
                className="text-sm font-medium text-foreground hover:text-sea-blue"
              >
                {item.label}
              </AppLink>
            ))}
            <LanguageSwitcher variant="onLight" />
            <LogoutButton />
          </nav>
          <div className="flex items-center gap-2 lg:hidden">
            <LanguageSwitcher variant="onLight" />
            <p className="max-w-28 truncate text-sm text-muted">{fullName}</p>
            <button
              type="button"
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-sea-blue-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
              aria-expanded={open}
              aria-controls="student-more-menu"
              onClick={() => setOpen((value) => !value)}
            >
              {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
              <span className="sr-only">{open ? tA11y("closeMenu") : tA11y("openMenu")}</span>
            </button>
          </div>
        </div>
        {open ? (
          <nav
            id="student-more-menu"
            aria-label={tA11y("studentMore")}
            className="border-t border-border px-4 py-3 lg:hidden"
          >
            <div className="grid grid-cols-2 gap-2">
              {desktopItems.map((item) => (
                <AppLink
                  key={item.href}
                  href={item.href}
                  className="min-h-11 rounded-lg px-2 py-2 text-sm font-medium text-foreground hover:bg-sea-blue-soft"
                >
                  {item.label}
                </AppLink>
              ))}
            </div>
            <div className="mt-3">
              <LogoutButton />
            </div>
          </nav>
        ) : null}
      </header>
      <nav
        aria-label={tA11y("studentShortcuts")}
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid grid-cols-4">
          {mobileItems.map((item) => {
            const Icon = item.icon;
            const isCurrent = pathname === item.href;

            return (
              <li key={item.href}>
                <AppLink
                  href={item.href}
                  className={cn(
                    "flex min-h-14 flex-col items-center justify-center gap-1 text-xs",
                    isCurrent ? "text-sea-blue" : "text-muted",
                  )}
                >
                  <Icon aria-hidden="true" size={18} />
                  {item.label}
                </AppLink>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
