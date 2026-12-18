import {
  BookOpen,
  Brain,
  ClipboardList,
  CreditCard,
  HelpCircle,
  LayoutDashboard,
  LineChart,
  Medal,
  ListChecks,
  Settings,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "../../components/ui/server-icons.ts";

import { studentRoutes } from "../constants/routes.ts";
import { DEFAULT_MOBILE_NAV, parseMobileNav, type MobileNavChoice } from "./mobile-nav.ts";

export type StudentNavGroup = "workspace" | "account";

export type StudentNavItemId =
  | "dashboard"
  | "subjects"
  | "practice"
  | "exams"
  | "mock"
  | "progress"
  | "rankings"
  | "revisionPlan"
  | "aiSupport"
  | "subscription"
  | "billing"
  | "help"
  | "settings";

export type StudentNavItem = {
  id: StudentNavItemId;
  href: string;
  group: StudentNavGroup;
  icon: LucideIcon;
  /** When false, keep in plan config but do not render a link. */
  available: boolean;
  /** Visible destination that does not grant the feature. */
  soon?: boolean;
};

/**
 * Student navigation. Only `available` items are rendered.
 * AI Tutor is always listed. `soon` marks a destination that does not grant access.
 */
export const STUDENT_NAV_PLAN: readonly StudentNavItem[] = [
  { id: "dashboard", href: studentRoutes.dashboard, group: "workspace", icon: LayoutDashboard, available: true },
  { id: "subjects", href: studentRoutes.subjects, group: "workspace", icon: BookOpen, available: true },
  { id: "practice", href: "/student/practice", group: "workspace", icon: Sparkles, available: false },
  { id: "exams", href: studentRoutes.exams, group: "workspace", icon: ClipboardList, available: true },
  { id: "mock", href: studentRoutes.mock, group: "workspace", icon: Brain, available: true },
  { id: "progress", href: studentRoutes.progress, group: "workspace", icon: LineChart, available: true },
  { id: "rankings", href: studentRoutes.rankings, group: "workspace", icon: Medal, available: true },
  { id: "revisionPlan", href: studentRoutes.revisionPlan, group: "workspace", icon: ListChecks, available: true },
  { id: "aiSupport", href: studentRoutes.aiTutor, group: "workspace", icon: Sparkles, available: true },
  { id: "subscription", href: studentRoutes.plans, group: "account", icon: CreditCard, available: true },
  { id: "billing", href: "/student/billing", group: "account", icon: CreditCard, available: true },
  { id: "help", href: studentRoutes.help, group: "account", icon: HelpCircle, available: true },
  { id: "settings", href: studentRoutes.settings, group: "account", icon: Settings, available: true },
] as const;

/** Phone bottom destinations. Students choose four of these. */
export type StudentBottomNavItemId = MobileNavChoice;

export type StudentBottomNavItem = {
  id: StudentBottomNavItemId;
  href: string;
  icon: LucideIcon;
  /** Href used for nested-route active matching. */
  matchHref: string;
};

const BOTTOM_NAV_CATALOG: Record<MobileNavChoice, StudentBottomNavItem> = {
  home: { id: "home", href: studentRoutes.dashboard, matchHref: studentRoutes.dashboard, icon: LayoutDashboard },
  subjects: { id: "subjects", href: studentRoutes.subjects, matchHref: studentRoutes.subjects, icon: BookOpen },
  exams: { id: "exams", href: studentRoutes.exams, matchHref: studentRoutes.exams, icon: ClipboardList },
  mock: { id: "mock", href: studentRoutes.mock, matchHref: studentRoutes.mock, icon: Brain },
  help: { id: "help", href: studentRoutes.help, matchHref: studentRoutes.help, icon: HelpCircle },
  profile: { id: "profile", href: studentRoutes.settings, matchHref: studentRoutes.settings, icon: UserRound },
};

export function studentBottomNav(choices: readonly string[] = DEFAULT_MOBILE_NAV) {
  return parseMobileNav(choices).map((id) => BOTTOM_NAV_CATALOG[id]);
}

export const STUDENT_BOTTOM_NAV: readonly StudentBottomNavItem[] = studentBottomNav();

export function getAvailableStudentNav(group?: StudentNavGroup, options?: { tutorIncluded?: boolean }) {
  return STUDENT_NAV_PLAN.filter((item) => item.available && (!group || item.group === group)).map((item) =>
    item.id === "aiSupport" ? { ...item, soon: options?.tutorIncluded !== true } : item,
  );
}

/** One current destination. A longer matching href wins if two rules overlap. */
export function pickStudentNavId(pathname: string, items: readonly { id: string; href: string }[]) {
  const matches = items.filter((item) => isStudentNavActive(pathname, item.href));
  if (matches.length === 0) return null;
  return matches.reduce((best, item) => (item.href.length > best.href.length ? item : best)).id;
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

  if (href === studentRoutes.exams) {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/student/past-papers/");
  }

  if (href === studentRoutes.progress) {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/dev/student-progress");
  }

  if (href === studentRoutes.rankings) {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/dev/student-rankings");
  }

  if (href === studentRoutes.revisionPlan) {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/dev/student-revision-plan");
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

  if (href === studentRoutes.aiTutor) {
    return pathname === href || pathname.startsWith(`${href}/`) || pathname.startsWith("/dev/student-ai-tutor");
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
    pathname.startsWith(`${studentRoutes.mock}/`) ||
    pathname.startsWith("/student/past-papers/") ||
    pathname.startsWith("/dev/student-practice/session") ||
    pathname.startsWith("/dev/student-practice/results")
  );
}
