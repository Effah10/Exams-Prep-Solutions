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
  { id: "subscription", href: "/student/subscription", group: "account", icon: CreditCard, available: false },
  { id: "help", href: studentRoutes.help, group: "account", icon: HelpCircle, available: true },
  { id: "settings", href: studentRoutes.settings, group: "account", icon: Settings, available: true },
] as const;

export function getAvailableStudentNav(group?: StudentNavGroup) {
  return STUDENT_NAV_PLAN.filter((item) => item.available && (group ? item.group === group : true));
}

export function isStudentNavActive(pathname: string, href: string) {
  if (href === studentRoutes.dashboard) {
    return pathname === href;
  }

  if (href === studentRoutes.subjects) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  if (href === studentRoutes.practice) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  if (href === studentRoutes.help) {
    return pathname === href || pathname.startsWith(`${href}/`);
  }

  return pathname === href || pathname.startsWith(`${href}/`);
}
