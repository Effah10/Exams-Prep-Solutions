"use client";

import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";

import { useStudentSupportUnread } from "@/components/student/help/support-unread-provider";
import type { MobileNavChoice } from "@/lib/student/mobile-nav";
import {
  isStudentNavActive,
  studentBottomNav,
} from "@/lib/student/navigation";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-portal.module.css";

/**
 * Phone primary destinations. Desktop sidebar stays the primary nav at ≥1024px.
 * Reuses the shared unread support count — no extra polling.
 */
export function StudentBottomNav({ choices }: { choices?: readonly MobileNavChoice[] }) {
  const pathname = usePathname();
  const tNav = useTranslations("student.nav");
  const tA11y = useTranslations("a11y");
  const tHelp = useTranslations("student.help");
  const unread = useStudentSupportUnread();
  const items = studentBottomNav(choices);

  return (
    <nav className={styles.bottomNav} aria-label={tA11y("mobileNav")}>
      <ul className={styles.bottomNavList}>
        {items.map((item) => {
          const Icon = item.icon;
          const active = isStudentNavActive(pathname, item.matchHref);
          const label = tNav(item.id);
          const showBadge = item.id === "help" && unread.count > 0;

          return (
            <li key={item.id} className={styles.bottomNavItem}>
              <Link
                href={item.href}
                prefetch
                className={cn(styles.bottomNavLink, active && styles.bottomNavLinkActive)}
                aria-current={active ? "page" : undefined}
                aria-label={
                  showBadge
                    ? tHelp("helpNavUnreadAria", { label, count: unread.count })
                    : label
                }
              >
                <BottomNavPending />
                <span className={styles.bottomNavIconWrap}>
                  <Icon aria-hidden="true" size={22} strokeWidth={active ? 2.25 : 1.85} />
                  {showBadge ? (
                    <span className={styles.bottomNavBadge} aria-hidden="true">
                      {unread.count > 99 ? "99+" : unread.count}
                    </span>
                  ) : null}
                </span>
                <span className={styles.bottomNavLabel}>{label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function BottomNavPending() {
  const { pending } = useLinkStatus();
  if (!pending) {
    return null;
  }
  return <span className={styles.bottomNavPending} aria-hidden="true" />;
}
