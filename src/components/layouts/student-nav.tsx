"use client";

import { BookOpen, ClipboardList, Home, Menu, Sparkles, X } from "lucide-react";
import { useState } from "react";

import { BrandMark } from "@/components/layouts/brand-mark";
import { AppLink } from "@/components/ui/app-link";
import { studentRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const desktopItems = [
  { href: studentRoutes.dashboard, label: "Dashboard" },
  { href: "/student/subjects", label: "Subjects" },
  { href: "/student/exams", label: "Mock exams" },
  { href: "/student/history", label: "History" },
  { href: "/student/progress", label: "Progress" },
  { href: "/student/ai-tutor", label: "AI tutor" },
  { href: "/student/subscription", label: "Subscription" },
  { href: "/student/support", label: "Support" },
  { href: "/student/settings", label: "Settings" },
];

const mobileItems = [
  { href: studentRoutes.dashboard, label: "Home", icon: Home },
  { href: "/student/subjects", label: "Subjects", icon: BookOpen },
  { href: "/student/exams", label: "Exams", icon: ClipboardList },
  { href: "/student/progress", label: "Progress", icon: Sparkles },
];

export function StudentNav() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex min-h-14 max-w-6xl items-center justify-between gap-3 px-4">
          <BrandMark href={studentRoutes.dashboard} compact />
          <nav aria-label="Student" className="hidden items-center gap-4 lg:flex">
            {desktopItems.map((item) => (
              <AppLink
                key={item.href}
                href={item.href}
                className="text-sm font-medium text-foreground hover:text-sea-blue"
              >
                {item.label}
              </AppLink>
            ))}
          </nav>
          <button
            type="button"
            className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue lg:hidden"
            aria-expanded={open}
            aria-controls="student-more-menu"
            onClick={() => setOpen((value) => !value)}
          >
            {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
            <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
          </button>
        </div>
        {open ? (
          <nav
            id="student-more-menu"
            aria-label="More student pages"
            className="border-t border-border px-4 py-3 lg:hidden"
          >
            <div className="grid grid-cols-2 gap-2">
              {desktopItems.map((item) => (
                <AppLink
                  key={item.href}
                  href={item.href}
                  className="min-h-11 rounded-lg px-2 py-2 text-sm font-medium text-foreground hover:bg-slate-50"
                >
                  {item.label}
                </AppLink>
              ))}
            </div>
          </nav>
        ) : null}
      </header>
      <nav
        aria-label="Student shortcuts"
        className="fixed inset-x-0 bottom-0 z-10 border-t border-border bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
      >
        <ul className="grid grid-cols-4">
          {mobileItems.map((item) => {
            const Icon = item.icon;
            const isCurrent = item.href === studentRoutes.dashboard;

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
