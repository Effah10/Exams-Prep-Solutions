"use client";

import {
  ChevronDown,
  CircleHelp,
  LogOut,
  Menu,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";

import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import type { StudentCrumb } from "@/components/student/student-breadcrumb";
import { useStudentOnboarding } from "@/components/student/tour/onboarding-provider";
import { logoutAction } from "@/lib/auth/actions";
import { studentRoutes } from "@/lib/constants/routes";
import { studentFirstName, studentInitials } from "@/lib/student/profile-display";
import { nextStudentTheme, type StudentTheme } from "@/lib/student/theme";
import { setStudentThemeAction } from "@/lib/student/theme-actions";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-portal.module.css";

type StudentTopbarProps = {
  fullName: string;
  avatarUrl?: string | null;
  theme: StudentTheme;
  sidebarCollapsed: boolean;
  onToggleSidebar: () => void;
  onOpenMenu: () => void;
  pageTitle: string;
  crumbs?: StudentCrumb[] | null;
};

/**
 * Theme, language, tutorial and account stay in the top bar on every viewport.
 * Icon controls use a compact size under 1024px so they fit phones.
 */
export function StudentTopbar({
  fullName,
  avatarUrl = null,
  theme,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenMenu,
  pageTitle,
  crumbs = null,
}: StudentTopbarProps) {
  const t = useTranslations("student.shell");
  const tA11y = useTranslations("a11y");
  const [pending, startTransition] = useTransition();
  const router = useRouter();
  const { replayTour } = useStudentOnboarding();
  const tutorialButtonRef = useRef<HTMLButtonElement>(null);

  const ThemeIcon = theme === "dark" ? Moon : Sun;
  const themeLabel = theme === "dark" ? t("themeDark") : t("themeLight");

  return (
    <header className={styles.topbar}>
      <div className={styles.topbarLeft}>
        <button
          type="button"
          className={cn(styles.iconButton, styles.iconButtonMobile)}
          aria-label={tA11y("openMenu")}
          aria-controls="student-sidebar-drawer"
          aria-haspopup="dialog"
          onClick={onOpenMenu}
        >
          <Menu aria-hidden="true" size={18} />
        </button>
        <button
          type="button"
          className={cn(styles.iconButton, styles.iconButtonDesktop)}
          aria-label={sidebarCollapsed ? t("expandSidebar") : t("collapseSidebar")}
          title={sidebarCollapsed ? t("expandSidebar") : t("collapseSidebar")}
          onClick={onToggleSidebar}
        >
          {sidebarCollapsed ? (
            <PanelLeftOpen aria-hidden="true" size={18} />
          ) : (
            <PanelLeftClose aria-hidden="true" size={18} />
          )}
        </button>
        {crumbs && crumbs.length > 0 ? (
          <nav className={styles.crumb} aria-label={t("breadcrumb")}>
            <ol className={styles.crumbList}>
              {crumbs.map((crumb, index) => {
                const last = index === crumbs.length - 1;
                return (
                  <li key={`${index}-${crumb.label}`} className={last ? styles.crumbItemCurrent : styles.crumbItem}>
                    <span aria-hidden="true">›</span>
                    {crumb.href && !last ? (
                      <Link href={crumb.href} className={styles.crumbLink}>
                        {crumb.label}
                      </Link>
                    ) : (
                      <span className={styles.crumbCurrent} aria-current={last ? "page" : undefined}>
                        {crumb.label}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </nav>
        ) : (
          <div className={styles.crumb} aria-label={t("breadcrumb")}>
            <span aria-hidden="true">›</span>
            <span className={styles.crumbCurrent}>{pageTitle}</span>
          </div>
        )}
      </div>
      <div className={styles.topbarRight}>
        <div className={styles.topbarPrefs} data-tour="theme-language">
          <span className={styles.tooltipHost} data-tooltip={`${t("theme")}: ${themeLabel}`}>
            <button
              type="button"
              className={styles.iconButton}
              aria-label={`${t("theme")}: ${themeLabel}`}
              disabled={pending}
              onClick={() => {
                const next = nextStudentTheme(theme);
                startTransition(async () => {
                  await setStudentThemeAction(next);
                  router.refresh();
                });
              }}
            >
              <ThemeIcon aria-hidden="true" size={16} />
            </button>
          </span>
          <LanguageSwitcher variant="onLight" />
        </div>
        <span className={cn(styles.tooltipHost, styles.topbarTutorial)} data-tooltip={t("tutorial")}>
          <button
            ref={tutorialButtonRef}
            type="button"
            className={styles.iconButton}
            aria-label={t("tutorial")}
            onClick={() => replayTour(tutorialButtonRef.current)}
          >
            <CircleHelp aria-hidden="true" size={16} />
          </button>
        </span>
        <ProfileMenu fullName={fullName} avatarUrl={avatarUrl} />
      </div>
    </header>
  );
}

function ProfileMenu({
  fullName,
  avatarUrl = null,
}: {
  fullName: string;
  avatarUrl?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const t = useTranslations("student.shell");
  const firstName = studentFirstName(fullName);
  const initials = studentInitials(fullName);

  useEffect(() => {
    if (!open) {
      return;
    }

    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className={styles.profileWrap} ref={rootRef} data-tour="profile-menu">
      <button
        ref={buttonRef}
        type="button"
        className={styles.profileTrigger}
        aria-expanded={open}
        aria-haspopup="menu"
        aria-controls={menuId}
        aria-label={t("accountMenu")}
        onClick={() => setOpen((value) => !value)}
      >
        <span className={styles.avatar} aria-hidden="true">
          {avatarUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- signed storage URL
            <img src={avatarUrl} alt="" className={styles.avatarImage} />
          ) : (
            initials
          )}
        </span>
        <span className={styles.profileName}>{firstName}</span>
        <ChevronDown aria-hidden="true" size={14} />
      </button>
      {open ? (
        <div id={menuId} role="menu" className={styles.menu}>
          <Link
            href={studentRoutes.settings}
            prefetch
            role="menuitem"
            className={styles.menuItem}
            onClick={() => setOpen(false)}
          >
            <Settings aria-hidden="true" size={16} />
            {t("profileSettings")}
          </Link>
          <form action={logoutAction}>
            <button type="submit" role="menuitem" className={styles.menuItem}>
              <LogOut aria-hidden="true" size={16} />
              {t("signOut")}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
