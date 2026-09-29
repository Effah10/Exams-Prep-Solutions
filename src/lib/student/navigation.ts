import {
  BookOpen,
  Brain,
  ClipboardList,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  LineChart,
  Settings,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";

import { studentRoutes } from "../constants/routes.ts";

export type StudentNavGroup = "workspace" | "account";

export type StudentNavItemId =
  | "dashboard"
  | "subjects"
  | "practice"
  | "mockExams"
  | "progress"
  | "aiSupport"
  | "subscription"
  | "help"
  | "settings";

export type StudentNavItem = {
  id: StudentNavItemId;
  href: string;
  group: StudentNavGroup;
  icon: LucideIcon;
  /** When false, keep in plan config but do not render a link. */
  available: boolean;
};

/**
 * Planned student navigation. Only `available` items are rendered.
 * Future destinations stay here without dead links or “Coming soon” rows.
 */
export const STUDENT_NAV_PLAN: readonly StudentNavItem[] = [
  { id: "dashboard", href: studentRoutes.dashboard, group: "workspace", icon: LayoutDashboard, available: true },
  { id: "subjects", href: studentRoutes.subjects, group: "workspace", icon: BookOpen, available: true },
  { id: "practice", href: "/student/practice", group: "workspace", icon: Sparkles, available: false },
  { id: "mockExams", href: "/student/exams", group: "workspace", icon: ClipboardList, available: false },
  { id: "progress", href: "/student/progress", group: "workspace", icon: LineChart, available: false },
  { id: "aiSupport", href: "/student/ai-tutor", group: "workspace", icon: Brain, available: false },
  { id: "subscription", href: studentRoutes.plans, group: "account", icon: CreditCard, available: true },
  { id: "help", href: studentRoutes.help, group: "account", icon: HelpCircle, available: true },
  { id: "settings", href: studentRoutes.settings, group: "account", icon: Settings, available: true },
] as const;

/** Phone bottom destinations (Phase 1). Labels: Home / Subjects / Help / Profile. */
export type StudentBottomNavItemId = "home" | "subjects" | "help" | "profile";

export type StudentBottomNavItem = {
  id: StudentBottomNavItemId;
  href: string;
  icon: LucideIcon;
  /** Href used for nested-route active matching. */
  matchHref: string;
};

export const STUDENT_BOTTOM_NAV: readonly StudentBottomNavItem[] = [
  {
    id: "home",
    href: studentRoutes.dashboard,
    matchHref: studentRoutes.dashboard,
    icon: LayoutDashboard,
  },
  {
    id: "subjects",
    href: studentRoutes.subjects,
    matchHref: studentRoutes.subjects,
    icon: BookOpen,
  },
  {
    id: "help",
    href: studentRoutes.help,
    matchHref: studentRoutes.help,
    icon: HelpCircle,
  },
  {
    id: "profile",
    href: studentRoutes.settings,
    matchHref: studentRoutes.settings,
    icon: UserRound,
  },
] as const;

export function getAvailableStudentNav(group?: StudentNavGroup) {
  return STUDENT_NAV_PLAN.filter((item) => item.available && (group ? item.group === group : true));
}

export function isStudentNavActive(pathname: string, href: string) {
  if (href === studentRoutes.dashboard) {
    return pathname === href || pathname.startsWith("/dev/student-dashboard");
  }

  if (href === studentRoutes.subjects) {
    // Practice lives under a subject, so its setup, session and results keep Subjects selected.
    return (
      pathname === href ||
      pathname.startsWith(`${href}/`) ||
      pathname.startsWith(`${studentRoutes.practice}/`) ||
      pathname.startsWith("/dev/student-subjects") ||
      pathname.startsWith("/dev/student-practice")
    );
  }

  if (href === studentRoutes.practice) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  if (href === studentRoutes.help) {
    return (
      pathname === href ||
      pathname.startsWith(`${href}/`) ||
      pathname.startsWith("/dev/student-help")
    );
  }

  if (href === studentRoutes.settings) {
    return (
      pathname === href ||
      pathname.startsWith(`${href}/`) ||
      pathname.startsWith("/dev/student-settings")
    );
  }

  if (href === studentRoutes.plans) {
    return (
      pathname === href ||
      pathname.startsWith(`${href}/`) ||
      pathname.startsWith("/dev/student-plans")
    );
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Hide phone chrome during focused practice sessions (leave safeguards stay elsewhere). */
export function shouldHideStudentBottomNav(pathname: string) {
  return (
    pathname.startsWith(`${studentRoutes.practice}/`) ||
    pathname.startsWith("/dev/student-practice/session") ||
    pathname.startsWith("/dev/student-practice/results")
  );
}
