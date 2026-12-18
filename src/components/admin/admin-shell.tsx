"use client";

import {
  BookOpen,
  CreditCard,
  ChevronDown,
  ChevronRight,
  ClipboardCheck,
  Medal,
  FileQuestion,
  GraduationCap,
  LayoutDashboard,
  Library,
  LifeBuoy,
  LogOut,
  Menu,
  MessageSquareText,
  Moon,
  NotebookTabs,
  ScrollText,
  Sun,
  Tag,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";

import { BrandLogo } from "@/components/layouts/brand-logo";
import { LanguageSwitcher } from "@/components/layouts/language-switcher";
import { activeAdminNavItem, isAdminNavActive, type AdminNavGroup, type AdminNavItemId } from "@/lib/admin/navigation";
import { setAdminThemeAction } from "@/lib/admin/theme-actions";
import { logoutAdminAction } from "@/lib/auth/actions";
import { adminRoutes } from "@/lib/constants/routes";
import { studentInitials } from "@/lib/student/profile-display";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-shell.module.css";

export type AdminShellNavGroup = {
  group: AdminNavGroup;
  items: { id: AdminNavItemId; href: string }[];
};

type AdminShellProps = {
  fullName: string;
  levelLabel: string;
  scopeLabel: string | null;
  theme: "light" | "dark";
  navGroups: AdminShellNavGroup[];
  children: ReactNode;
};

const NAV_ICONS: Record<AdminNavItemId, LucideIcon> = {
  dashboard: LayoutDashboard,
  subjects: BookOpen,
  questions: FileQuestion,
  examPapers: NotebookTabs,
  tutorSources: Library,
  tutorAnswer: MessageSquareText,
  students: GraduationCap,
  theoryMarking: ClipboardCheck,
  rankings: Medal,
  team: UsersRound,
  support: LifeBuoy,
  audit: ScrollText,
  payments: CreditCard,
  promotions: Tag,
};

export function AdminShell({ fullName, levelLabel, scopeLabel, theme, navGroups, children }: AdminShellProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const roleLine = scopeLabel ? `${levelLabel} · ${scopeLabel}` : levelLabel;

  return (
    <div className={styles.shell} data-theme={theme} data-admin-shell="true">
      <AdminSidebar fullName={fullName} roleLine={roleLine} navGroups={navGroups} mode="desktop" />
      <div className={styles.frame}>
        <AdminTopbar
          fullName={fullName}
          roleLine={roleLine}
          theme={theme}
          drawerOpen={drawerOpen}
          menuButtonRef={menuButtonRef}
          onOpenDrawer={() => setDrawerOpen(true)}
        />
        <main id="main-content" tabIndex={-1} className={styles.main}>
          {children}
        </main>
      </div>
      <AdminDrawer
        open={drawerOpen}
        onClose={closeDrawer}
        returnFocusTo={menuButtonRef}
        fullName={fullName}
        roleLine={roleLine}
        navGroups={navGroups}
      />
    </div>
  );
}

function AdminSidebar({
  fullName,
  roleLine,
  navGroups,
  mode,
  onNavigate,
}: {
  fullName: string;
  roleLine: string;
  navGroups: AdminShellNavGroup[];
  mode: "desktop" | "drawer";
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const navRef = useRef<HTMLElement>(null);
  const t = useTranslations("admin.shell");
  const tNav = useTranslations("admin.nav");
  const tA11y = useTranslations("a11y");

  useEffect(() => {
    const active = navRef.current?.querySelector<HTMLElement>('[aria-current="page"]');
    active?.scrollIntoView({ block: "nearest" });
  }, [pathname]);

  return (
    <div className={styles.sidebar} data-mode={mode}>
      <div className={styles.brand}>
        <span className={styles.logoPlate}>
          <BrandLogo href={adminRoutes.dashboard} variant="horizontal" width={132} eager />
        </span>
      </div>
      <p className={styles.portalLabel}>{t("portal")}</p>
      <nav
        ref={navRef}
        aria-label={tA11y("adminNav")}
        className={styles.nav}
        onFocus={(event) => {
          if (event.target instanceof HTMLElement) event.target.scrollIntoView({ block: "nearest" });
        }}
      >
        {navGroups.map((group) => (
          <div key={group.group} className={styles.group}>
            <p className={styles.groupLabel}>{tNav(`groups.${group.group}`)}</p>
            {group.items.map((item) => {
              const Icon = NAV_ICONS[item.id];
              const active = isAdminNavActive(pathname, item.href);
              return (
                <Link
                  key={item.id}
                  href={item.href}
                  prefetch
                  className={cn(styles.navLink, active && styles.navActive)}
                  aria-current={active ? "page" : undefined}
                  onClick={onNavigate}
                >
                  <Icon aria-hidden="true" size={18} strokeWidth={1.75} />
                  <span>{tNav(item.id)}</span>
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className={styles.sidebarFoot}>
        <div className={styles.accountCard}>
          <span className={styles.avatar} aria-hidden="true">
            {studentInitials(fullName)}
          </span>
          <div className={styles.accountMeta}>
            <p className={styles.accountName}>{fullName}</p>
            <p className={styles.accountRole}>{roleLine}</p>
          </div>
          <form action={logoutAdminAction}>
            <button type="submit" className={styles.signOut} aria-label={t("signOut")} title={t("signOut")}>
              <LogOut aria-hidden="true" size={16} />
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function AdminTopbar({
  fullName,
  roleLine,
  theme,
  drawerOpen,
  menuButtonRef,
  onOpenDrawer,
}: {
  fullName: string;
  roleLine: string;
  theme: "light" | "dark";
  drawerOpen: boolean;
  menuButtonRef: React.RefObject<HTMLButtonElement | null>;
  onOpenDrawer: () => void;
}) {
  const t = useTranslations("admin.shell");
  const tNav = useTranslations("admin.nav");
  const tA11y = useTranslations("a11y");
  const pathname = usePathname();
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const current = activeAdminNavItem(pathname);
  const ThemeIcon = theme === "dark" ? Moon : Sun;
  const themeLabel = `${t("theme")}: ${theme === "dark" ? t("themeDark") : t("themeLight")}`;

  return (
    <header className={styles.topbar}>
      <div className={styles.topbarLeft}>
        <button
          ref={menuButtonRef}
          type="button"
          className={cn(styles.iconButton, styles.menuButton)}
          aria-label={tA11y("openMenu")}
          aria-expanded={drawerOpen}
          aria-controls="admin-nav-drawer"
          onClick={onOpenDrawer}
        >
          <Menu aria-hidden="true" size={18} />
        </button>
        <nav aria-label={t("breadcrumb")} className={styles.crumbs}>
          <ol className={styles.crumbList}>
            {current ? (
              <>
                <li className={cn(styles.crumbItem, styles.crumbParent)}>
                  <Link href={adminRoutes.dashboard} className="hover:underline">
                    {t("portalShort")}
                  </Link>
                  <ChevronRight aria-hidden="true" size={14} />
                </li>
                {current.id !== "dashboard" ? (
                  <li className={cn(styles.crumbItem, styles.crumbParent)}>
                    <span>{tNav(`groups.${current.group}`)}</span>
                    <ChevronRight aria-hidden="true" size={14} />
                  </li>
                ) : null}
                <li className={styles.crumbItem}>
                  <span className={styles.crumbCurrent} aria-current="page">
                    {tNav(current.id)}
                  </span>
                </li>
              </>
            ) : (
              <li className={styles.crumbItem}>
                <Link href={adminRoutes.dashboard} className={styles.crumbCurrent}>
                  {t("portalShort")}
                </Link>
              </li>
            )}
          </ol>
        </nav>
      </div>
      <div className={styles.topbarRight}>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={themeLabel}
          title={themeLabel}
          disabled={pending}
          onClick={() => {
            startTransition(async () => {
              await setAdminThemeAction(theme === "dark" ? "light" : "dark");
              router.refresh();
            });
          }}
        >
          <ThemeIcon aria-hidden="true" size={16} />
        </button>
        <LanguageSwitcher variant="onLight" />
        <ProfileMenu fullName={fullName} roleLine={roleLine} />
      </div>
    </header>
  );
}

function ProfileMenu({ fullName, roleLine }: { fullName: string; roleLine: string }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const t = useTranslations("admin.shell");

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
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
    <div className={styles.profileWrap} ref={rootRef}>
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
        <span className={cn(styles.avatar, styles.profileAvatar)} aria-hidden="true">
          {studentInitials(fullName)}
        </span>
        <span className={styles.profileText}>
          <span className={styles.profileName}>{fullName}</span>
        </span>
        <ChevronDown aria-hidden="true" size={14} />
      </button>
      {open ? (
        <div id={menuId} role="menu" className={styles.menu}>
          <p className={styles.menuMeta}>
            <span className={styles.menuMetaName}>{fullName}</span>
            {roleLine}
          </p>
          <form action={logoutAdminAction}>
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

function AdminDrawer({
  open,
  onClose,
  returnFocusTo,
  fullName,
  roleLine,
  navGroups,
}: {
  open: boolean;
  onClose: () => void;
  returnFocusTo: React.RefObject<HTMLButtonElement | null>;
  fullName: string;
  roleLine: string;
  navGroups: AdminShellNavGroup[];
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const tA11y = useTranslations("a11y");

  useEffect(() => {
    if (!open) return;
    const returnTarget = returnFocusTo.current;
    const focusables = () =>
      Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])') ?? [],
      );
    focusables()[0]?.focus();

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key === "Tab") {
        const items = focusables();
        if (items.length === 0) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    };

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
      returnTarget?.focus();
    };
  }, [open, onClose, returnFocusTo]);

  if (!open) return null;

  return (
    <div className={styles.drawerRoot} role="presentation">
      <button type="button" className={styles.drawerBackdrop} aria-label={tA11y("closeMenu")} onClick={onClose} />
      <div
        ref={panelRef}
        id="admin-nav-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className={styles.drawerPanel}
      >
        <h2 id={titleId} className="sr-only">
          {tA11y("adminNav")}
        </h2>
        <AdminSidebar fullName={fullName} roleLine={roleLine} navGroups={navGroups} mode="drawer" onNavigate={onClose} />
      </div>
    </div>
  );
}
