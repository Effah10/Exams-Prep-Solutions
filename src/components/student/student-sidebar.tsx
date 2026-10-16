"use client";

import { ExternalLink, LogOut } from "lucide-react";
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { useStudentSupportUnread } from "@/components/student/help/support-unread-provider";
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
          activeId={pickStudentNavId(pathname, getAvailableStudentNav())}
          collapsed={collapsed}
          tNav={tNav}
          onNavigate={onNavigate}
        />
        <NavGroup
          group="account"
          label={t("account")}
          activeId={pickStudentNavId(pathname, getAvailableStudentNav())}
          collapsed={collapsed}
          tNav={tNav}
          onNavigate={onNavigate}
        />
      </nav>
      <div className={styles.sidebarFoot}>
        <Link href={publicRoutes.home} className={styles.backLink} onClick={onNavigate}>
          <ExternalLink aria-hidden="true" size={16} />
          <span className={styles.backLabel}>{t("backToWebsite")}</span>
        </Link>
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
}: {
  group: StudentNavGroup;
  label: string;
  activeId: string | null;
  collapsed: boolean;
  tNav: ReturnType<typeof useTranslations>;
  onNavigate?: () => void;
}) {
  const items = getAvailableStudentNav(group);
  const unread = useStudentSupportUnread();
  const tHelp = useTranslations("student.help");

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
        const showBadge = item.id === "help" && unread.count > 0;

        return (
          <Link
            key={item.id}
            href={item.href}
            prefetch
            className={cn(styles.navLink, active && styles.navActive)}
            aria-current={active ? "page" : undefined}
            title={collapsed ? itemLabel : undefined}
            aria-label={
              showBadge
                ? tHelp("helpNavUnreadAria", { label: itemLabel, count: unread.count })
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
            {showBadge && !collapsed ? (
              <span className={styles.navBadge} aria-hidden="true">
                {unread.count > 99 ? "99+" : unread.count}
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
};

export function StudentDrawer({ open, fullName, avatarUrl = null, onClose }: StudentDrawerProps) {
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
        />
      </div>
    </div>
  );
}
