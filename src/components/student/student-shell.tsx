"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useState, useSyncExternalStore, type ReactNode } from "react";

import { StudentOnboardingProvider } from "@/components/student/tour/onboarding-provider";
import { StudentDrawer, StudentSidebar } from "@/components/student/student-sidebar";
import { StudentTopbar } from "@/components/student/student-topbar";
import { studentRoutes } from "@/lib/constants/routes";
import type { StudentTheme } from "@/lib/student/theme";
import type { StudentOnboardingRecord, StudyActionKind } from "@/lib/student/tours/dashboard-tour";
import { cn } from "@/utils/cn";
import styles from "@/components/student/student-portal.module.css";

const SIDEBAR_STORAGE_KEY = "eps-student-sidebar-collapsed";
const SIDEBAR_CHANGE = "eps-student-sidebar-change";

function subscribeSidebar(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(SIDEBAR_CHANGE, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(SIDEBAR_CHANGE, onStoreChange);
  };
}

function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

type StudentShellProps = {
  fullName: string;
  userId: string;
  theme: StudentTheme;
  onboarding: StudentOnboardingRecord | null;
  studyActionKind?: StudyActionKind;
  children: ReactNode;
};

export function StudentShell({
  fullName,
  userId,
  theme,
  onboarding,
  studyActionKind = "explore",
  children,
}: StudentShellProps) {
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const pathname = usePathname();
  const tNav = useTranslations("student.nav");
  const pageTitle = resolvePageTitle(pathname, tNav);
  const resolvedTheme = theme === "dark" ? "dark" : "light";

  const toggleSidebar = useCallback(() => {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "0" : "1");
    } catch {
      // Ignore storage failures; collapse remains optional UX state.
    }
    window.dispatchEvent(new Event(SIDEBAR_CHANGE));
  }, [collapsed]);

  return (
    <StudentOnboardingProvider
      userId={userId}
      initialRecord={onboarding}
      studyActionKind={studyActionKind}
    >
      <div
        className={cn(styles.shell, collapsed && styles.shellCollapsed)}
        data-theme={resolvedTheme}
        data-sidebar={collapsed ? "collapsed" : "expanded"}
      >
        <StudentSidebar fullName={fullName} collapsed={collapsed} mode="desktop" />
        <div className={styles.frame}>
          <StudentTopbar
            fullName={fullName}
            theme={resolvedTheme}
            sidebarCollapsed={collapsed}
            onToggleSidebar={toggleSidebar}
            onOpenDrawer={() => setDrawerOpen(true)}
            pageTitle={pageTitle}
          />
          <main id="main-content" tabIndex={-1} className={styles.main}>
            {children}
          </main>
        </div>
        <StudentDrawer open={drawerOpen} fullName={fullName} onClose={() => setDrawerOpen(false)} />
      </div>
    </StudentOnboardingProvider>
  );
}

function resolvePageTitle(pathname: string, tNav: ReturnType<typeof useTranslations>) {
  if (pathname.startsWith(studentRoutes.settings)) {
    return tNav("settings");
  }

  return tNav("dashboard");
}
