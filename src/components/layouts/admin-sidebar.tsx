"use client";

import { usePathname } from "next/navigation";
import { Menu, X } from "lucide-react";
import { useState } from "react";

import { LogoutButton } from "@/components/auth/logout-button";
import { BrandMark } from "@/components/layouts/brand-mark";
import { AppLink } from "@/components/ui/app-link";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const adminItems = [
  { href: adminRoutes.dashboard, label: "Overview" },
  { href: adminRoutes.subjects, label: "Subjects" },
  { href: adminRoutes.topics, label: "Topics" },
  { href: adminRoutes.questions, label: "Questions" },
  { href: "/admin/exams", label: "Exams" },
  { href: "/admin/students", label: "Students" },
  { href: "/admin/subscriptions", label: "Subscriptions" },
  { href: "/admin/payments", label: "Payments" },
  { href: "/admin/reports", label: "Reports" },
  { href: "/admin/ai-usage", label: "AI usage" },
  { href: "/admin/support-tickets", label: "Support" },
  { href: "/admin/announcements", label: "Announcements" },
  { href: "/admin/faqs", label: "FAQ" },
  { href: "/admin/settings", label: "Settings" },
];

type AdminSidebarProps = {
  fullName: string;
};

export function AdminSidebar({ fullName }: AdminSidebarProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <header className="flex min-h-14 items-center justify-between border-b border-border bg-white px-4 lg:hidden">
        <BrandMark href={adminRoutes.dashboard} compact />
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-sea-blue-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
          aria-expanded={open}
          aria-controls="admin-mobile-nav"
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <X aria-hidden="true" size={22} /> : <Menu aria-hidden="true" size={22} />}
          <span className="sr-only">{open ? "Close menu" : "Open menu"}</span>
        </button>
      </header>
      {open ? (
        <nav id="admin-mobile-nav" aria-label="Admin" className="border-b border-border bg-white px-4 py-3 lg:hidden">
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-sea-blue">Admin</p>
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
          <p className="mt-3 text-xs font-medium uppercase tracking-wide text-sea-blue">Admin</p>
          <p className="mt-1 text-sm text-muted">{fullName}</p>
        </div>
        <nav aria-label="Admin" className="flex-1 overflow-y-auto px-3 py-4">
          <AdminNavList />
        </nav>
        <div className="border-t border-border px-3 py-3">
          <LogoutButton />
        </div>
      </aside>
    </>
  );
}

function AdminNavList() {
  const pathname = usePathname();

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
