"use client";

import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { StudentBottomNav } from "@/components/student/student-bottom-nav";
import { StudentCrumbsContext, type StudentCrumb } from "@/components/student/student-breadcrumb";
import {
  StudentOnboardingOverlays,
  StudentOnboardingProvider,
} from "@/components/student/tour/onboarding-provider";
import { StudentSupportUnreadProvider } from "@/components/student/help/support-unread-provider";
import { StudentResultsUnreadProvider } from "@/components/student/results/results-unread-provider";
import { StudentDrawer, StudentSidebar } from "@/components/student/student-sidebar";
import { StudentTopbar } from "@/components/student/student-topbar";
import { AskTutorFab } from "@/components/student/tutor/ask-tutor-fab";
import { studentRoutes } from "@/lib/constants/routes";
import {
  STUDENT_AVATAR_CHANGE_EVENT,
  type StudentAvatarChangeDetail,
} from "@/lib/student/avatar/client-sync";
import { shouldHideStudentBottomNav } from "@/lib/student/navigation";
import type { MobileNavChoice } from "@/lib/student/mobile-nav";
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
  avatarUrl?: string | null;
  unreadTicketCount?: number;
  unreadResultCount?: number;
  bottomNav?: readonly MobileNavChoice[];
  tutorIncluded?: boolean;
  children: ReactNode;
};

export function StudentShell({
  fullName,
  userId,
  theme,
  onboarding,
  studyActionKind = "explore",
  avatarUrl = null,
  unreadTicketCount = 0,
  unreadResultCount = 0,
  bottomNav,
  tutorIncluded = false,
  children,
}: StudentShellProps) {
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);
  const [liveAvatarUrl, setLiveAvatarUrl] = useState(avatarUrl);
  const [syncedServerAvatar, setSyncedServerAvatar] = useState(avatarUrl);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [menuPath, setMenuPath] = useState<string | null>(null);
  const [crumbs, setCrumbs] = useState<StudentCrumb[] | null>(null);
  const pathname = usePathname();
  const menuOpen = menuPath === pathname;
  const tNav = useTranslations("student.nav");
  const pageTitle = resolvePageTitle(pathname, tNav);
  const resolvedTheme = theme === "dark" ? "dark" : "light";
  const hideBottomNav = shouldHideStudentBottomNav(pathname) || keyboardOpen;
  const bottomNavVisible = !hideBottomNav;

  if (syncedServerAvatar !== avatarUrl) {
    setSyncedServerAvatar(avatarUrl);
    setLiveAvatarUrl(avatarUrl);
  }

  useEffect(() => {
    const onAvatarChange = (event: Event) => {
      const detail = (event as CustomEvent<StudentAvatarChangeDetail>).detail;
      setLiveAvatarUrl(detail?.url ?? null);
    };
    window.addEventListener(STUDENT_AVATAR_CHANGE_EVENT, onAvatarChange);
    return () => window.removeEventListener(STUDENT_AVATAR_CHANGE_EVENT, onAvatarChange);
  }, []);

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) {
      return;
    }

    const syncKeyboard = () => {
      // Soft keyboard typically shrinks the visual viewport; hide the bar so composers stay reachable.
      const obscured = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardOpen(obscured > 120);
    };

    syncKeyboard();
    viewport.addEventListener("resize", syncKeyboard);
    viewport.addEventListener("scroll", syncKeyboard);
    return () => {
      viewport.removeEventListener("resize", syncKeyboard);
      viewport.removeEventListener("scroll", syncKeyboard);
    };
  }, []);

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
      <StudentSupportUnreadProvider initialCount={unreadTicketCount}>
        <StudentResultsUnreadProvider initialCount={unreadResultCount}>
          <div
            className={cn(styles.shell, collapsed && styles.shellCollapsed)}
            data-theme={resolvedTheme}
            data-sidebar={collapsed ? "collapsed" : "expanded"}
            data-bottom-nav={bottomNavVisible ? "visible" : "hidden"}
            data-student-shell="true"
          >
            <StudentSidebar fullName={fullName} avatarUrl={liveAvatarUrl} collapsed={collapsed} mode="desktop" tutorIncluded={tutorIncluded} />
            <div className={styles.frame}>
              <StudentTopbar
                fullName={fullName}
                avatarUrl={liveAvatarUrl}
                theme={resolvedTheme}
                sidebarCollapsed={collapsed}
                onToggleSidebar={toggleSidebar}
                onOpenMenu={() => setMenuPath(pathname)}
                pageTitle={pageTitle}
                crumbs={crumbs}
              />
              <main id="main-content" tabIndex={-1} className={styles.main}>
                <StudentCrumbsContext.Provider value={setCrumbs}>{children}</StudentCrumbsContext.Provider>
              </main>
            </div>
            {bottomNavVisible ? <StudentBottomNav choices={bottomNav} /> : null}
            <StudentDrawer
              open={menuOpen}
              fullName={fullName}
              avatarUrl={liveAvatarUrl}
              onClose={() => setMenuPath(null)}
              tutorIncluded={tutorIncluded}
            />
            <StudentOnboardingOverlays />
            <AskTutorFab tutorIncluded={tutorIncluded} />
          </div>
        </StudentResultsUnreadProvider>
      </StudentSupportUnreadProvider>
    </StudentOnboardingProvider>
  );
}

function resolvePageTitle(pathname: string, tNav: ReturnType<typeof useTranslations>) {
  if (pathname.startsWith(studentRoutes.exams) || pathname.startsWith("/student/past-papers/")) {
    return tNav("exams");
  }

  if (pathname.startsWith(studentRoutes.mock)) {
    return tNav("mock");
  }

  if (pathname.startsWith(studentRoutes.settings) || pathname.startsWith("/dev/student-settings")) {
    return tNav("settings");
  }

  if (
    pathname.startsWith(studentRoutes.subjects) ||
    pathname.startsWith(`${studentRoutes.practice}/`) ||
    pathname.startsWith("/dev/student-subjects") ||
    pathname.startsWith("/dev/student-practice")
  ) {
    return tNav("subjects");
  }

  if (pathname.startsWith(studentRoutes.help) || pathname.startsWith("/dev/student-help")) {
    return tNav("help");
  }

  if (pathname === "/student/billing") return tNav("billing");
  if (pathname.startsWith(studentRoutes.plans) || pathname.startsWith("/dev/student-plans")) {
    return tNav("subscription");
  }

  if (pathname.startsWith(studentRoutes.progress) || pathname.startsWith("/dev/student-progress")) {
    return tNav("progress");
  }

  if (pathname.startsWith(studentRoutes.rankings) || pathname.startsWith("/dev/student-rankings")) {
    return tNav("rankings");
  }

  if (pathname.startsWith(studentRoutes.revisionPlan) || pathname.startsWith("/dev/student-revision-plan")) {
    return tNav("revisionPlan");
  }

  if (pathname.startsWith(studentRoutes.aiTutor) || pathname.startsWith("/dev/student-ai-tutor")) {
    return tNav("aiSupport");
  }

  return tNav("dashboard");
}
