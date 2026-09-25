"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";

import { useStudentSupportUnread } from "@/components/student/help/support-unread-provider";
import styles from "@/components/student/student-help.module.css";
import { studentRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";

type Props = {
  unreadCount?: number;
};

export function StudentHelpNav({ unreadCount }: Props) {
  const t = useTranslations("student.help");
  const pathname = usePathname();
  const live = useStudentSupportUnread();
  const count = typeof unreadCount === "number" ? unreadCount : live.count;

  const onHelp = pathname === studentRoutes.help;
  const onTickets =
    pathname === studentRoutes.helpTickets || pathname.startsWith(`${studentRoutes.helpTickets}/`);
  const onNew = pathname === studentRoutes.helpNew;

  return (
    <nav className={styles.helpNav} aria-label={t("supportNav")}>
      <div className={styles.helpNavTabs}>
        <Link
          href={studentRoutes.help}
          className={cn(styles.helpNavTab, onHelp && styles.helpNavTabActive)}
          aria-current={onHelp ? "page" : undefined}
        >
          {t("navHelpCentre")}
        </Link>
        <Link
          href={studentRoutes.helpTickets}
          className={cn(styles.helpNavTab, onTickets && styles.helpNavTabActive)}
          aria-current={onTickets ? "page" : undefined}
        >
          <span>{t("navMyTickets")}</span>
          {count > 0 ? (
            <span className={styles.helpNavBadge} aria-label={t("unreadCountAria", { count })}>
              {count > 99 ? "99+" : count}
            </span>
          ) : null}
        </Link>
      </div>
      <Link
        href={studentRoutes.helpNew}
        className={cn(styles.primaryButton, onNew && styles.helpNavNewActive)}
      >
        <Plus size={16} aria-hidden="true" />
        {t("newTicket")}
      </Link>
    </nav>
  );
}
