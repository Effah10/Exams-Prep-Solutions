"use client";

import { LogOut } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { useStudentSupportUnread } from "@/components/student/help/support-unread-provider";
import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { logoutAction } from "@/lib/auth/actions";
import { publicRoutes } from "@/lib/constants/routes";
import {
  getAvailableStudentNav,
  pickStudentNavId,
  type StudentNavGroup,
} from "@/lib/student/navigation";
import { studentInitials } from "@/lib/student/profile-display";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-portal.module.css";

type StudentSidebarProps = {
  tutorIncluded?: boolean;
  fullName: string;
  avatarUrl?: string | null;
  collapsed: boolean;
  mode: "desktop" | "drawer";
  onNavigate?: () => void;
};

export function StudentSidebar({
  fullName,
  avatarUrl = null,
  collapsed,
  mode,
  onNavigate,
  tutorIncluded = false,
}: StudentSidebarProps) {
  const pathname = usePathname();
  const t = useTranslations("student.shell");
  const tNav = useTranslations("student.nav");
  const tA11y = useTranslations("a11y");
  const initials = studentInitials(fullName);

  return (
    <div className={cn(styles.sidebar, collapsed && styles.sidebarCollapsed)} data-mode={mode}>
      <div className={styles.sidebarBrand}>
        <span className={styles.logoPlate}>
          <BrandLogo
            href={publicRoutes.home}
            variant={collapsed ? "emblem" : "horizontal"}
            width={collapsed ? 28 : 132}
            eager
          />
        </span>
      </div>
      <p className={styles.portalLabel}>{t("portal")}</p>
      <nav aria-label={tA11y("studentNav")} className={styles.nav}>
        <NavGroup
          group="workspace"
          label={t("workspace")}
          activeId={pickStudentNavId(pathname, getAvailableStudentNav(undefined, { tutorIncluded }))}
          collapsed={collapsed}
          tNav={tNav}
          onNavigate={onNavigate}
          tutorIncluded={tutorIncluded}
        />
        <NavGroup
          group="account"
          label={t("account")}
          activeId={pickStudentNavId(pathname, getAvailableStudentNav(undefined, { tutorIncluded }))}
          collapsed={collapsed}
          tNav={tNav}
          onNavigate={onNavigate}
        />
      </nav>
      <div className={styles.sidebarFoot}>
        <div className={styles.accountCard}>
          <span className={styles.avatar} aria-hidden="true">
            {avatarUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={avatarUrl} alt="" className={styles.avatarImage} />
            ) : (
              initials
            )}
          </span>
          <div className={styles.accountMeta}>
            <p className={styles.accountName}>{fullName}</p>
            <p className={styles.accountRole}>{t("studentRole")}</p>
          </div>
          <form action={logoutAction}>
            <button type="submit" className={styles.signOutIcon} title={t("signOut")} aria-label={t("signOut")}>
              <LogOut aria-hidden="true" size={16} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function NavGroup({
  group,
  label,
  activeId,
  collapsed,
  tNav,
  onNavigate,
  tutorIncluded = false,
}: {
  group: StudentNavGroup;
  label: string;
  activeId: string | null;
  collapsed: boolean;
  tNav: ReturnType<typeof useTranslations>;
  onNavigate?: () => void;
  tutorIncluded?: boolean;
}) {
  const items = getAvailableStudentNav(group, { tutorIncluded });
  const helpUnread = useStudentSupportUnread();
  const resultsUnread = useStudentResultsUnread();
  const tHelp = useTranslations("student.help");
  const tProgress = useTranslations("student.progress");

  if (items.length === 0) {
    return null;
  }

  return (
    <div className={styles.group}>
      <p className={styles.groupLabel}>{label}</p>
      {items.map((item) => {
        const Icon = item.icon;
        const active = item.id === activeId;
        const itemLabel = tNav(item.id);
        const soonLabel = item.soon ? tNav("comingSoon") : "";
        const badgeCount = item.id === "help"
          ? helpUnread.count
          : item.id === "progress"
            ? resultsUnread.count
            : 0;
        const showBadge = badgeCount > 0;
        const unreadAria = item.id === "help"
          ? tHelp("helpNavUnreadAria", { label: itemLabel, count: badgeCount })
          : item.id === "progress"
            ? tProgress("progressNavUnreadAria", { label: itemLabel, count: badgeCount })
            : null;

        return (
          <Link
            key={item.id}
            href={item.href}
            prefetch
            className={cn(styles.navLink, active && styles.navActive)}
            aria-current={active ? "page" : undefined}
            title={collapsed ? (soonLabel ? `${itemLabel}. ${soonLabel}` : itemLabel) : undefined}
            aria-label={
              showBadge && unreadAria
                ? unreadAria
                : soonLabel
                  ? `${itemLabel}. ${soonLabel}`
                  : undefined
            }
            onClick={onNavigate}
          >
            <NavLinkPending />
            <span className={styles.navIconWrap}>
              <Icon aria-hidden="true" size={18} strokeWidth={1.75} />
              {showBadge && collapsed ? (
                <span className={styles.navBadgeDot} aria-hidden="true" />
              ) : null}
            </span>
            <span className={styles.navLabel}>{itemLabel}</span>
            {item.soon && !collapsed ? <span className={styles.navSoon}>{soonLabel}</span> : null}
            {showBadge && !collapsed ? (
              <span className={styles.navBadge} aria-hidden="true">
                {badgeCount > 99 ? "99+" : badgeCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </div>
  );
}

/** Subtle pending cue on the clicked nav item — does not replace page content. */
function NavLinkPending() {
  const { pending } = useLinkStatus();
  if (!pending) {
    return null;
  }
  return <span className={styles.navPending} aria-hidden="true" />;
}

type StudentDrawerProps = {
  open: boolean;
  fullName: string;
  avatarUrl?: string | null;
  onClose: () => void;
  tutorIncluded?: boolean;
};

export function StudentDrawer({ open, fullName, avatarUrl = null, onClose, tutorIncluded = false }: StudentDrawerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const previouslyFocused = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const tA11y = useTranslations("a11y");

  useEffect(() => {
    if (!open) {
      return;
    }

    previouslyFocused.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])',
    );
    focusable?.[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
    };

    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      previouslyFocused.current?.focus();
    };
  }, [onClose, open]);

  if (!open) {
    return null;
  }

  return (
    <div className={styles.drawerRoot} role="presentation">
      <button type="button" className={styles.drawerBackdrop} aria-label={tA11y("closeMenu")} onClick={onClose} />
      <div
        ref={panelRef}
        id="student-sidebar-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={styles.drawerPanel}
      >
        <h2 id={titleId} className="sr-only">
          {tA11y("studentNav")}
        </h2>
        <StudentSidebar
          fullName={fullName}
          avatarUrl={avatarUrl}
          collapsed={false}
          mode="drawer"
          onNavigate={onClose}
          tutorIncluded={tutorIncluded}
        />
      </div>
    </div>
  );
}
