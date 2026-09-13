"use client";

import { Menu, X } from "lucide-react";
import { useState } from "react";

import { BrandMark } from "@/components/layouts/brand-mark";
import { AppLink } from "@/components/ui/app-link";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

const adminItems = [
  { href: adminRoutes.dashboard, label: "Overview" },
  { href: "/admin/subjects", label: "Content" },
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

export function AdminSidebar() {
  const [open, setOpen] = useState(false);

  return (
    <>
      <header className="flex min-h-14 items-center justify-between border-b border-border bg-white px-4 lg:hidden">
        <BrandMark href={adminRoutes.dashboard} compact />
        <button
          type="button"
          className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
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
          <AdminNavList />
        </nav>
      ) : null}
      <aside className="hidden w-60 shrink-0 border-r border-border bg-white lg:flex lg:flex-col">
        <div className="border-b border-border px-4 py-4">
          <BrandMark href={adminRoutes.dashboard} compact />
        </div>
        <nav aria-label="Admin" className="flex-1 overflow-y-auto px-3 py-4">
          <AdminNavList />
        </nav>
      </aside>
    </>
  );
}

function AdminNavList() {
  return (
    <ul className="space-y-1">
      {adminItems.map((item) => {
        const isCurrent = item.href === adminRoutes.dashboard;

        return (
          <li key={item.href}>
            <AppLink
              href={item.href}
              className={cn(
                "flex min-h-10 items-center rounded-lg px-3 text-sm font-medium",
                isCurrent ? "bg-sea-blue/10 text-sea-blue" : "text-foreground hover:bg-slate-50",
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
