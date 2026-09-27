import { adminRoutes } from "../constants/routes.ts";
import { canManageTeam, hasAdminPermission, type AdminAccess, type AdminPermission } from "./permissions.ts";

export const ADMIN_NAV_GROUPS = ["overview", "learning", "people", "operations", "system"] as const;
export type AdminNavGroup = (typeof ADMIN_NAV_GROUPS)[number];

export type AdminNavItemId = "dashboard" | "subjects" | "topics" | "questions" | "team" | "support" | "audit";

export type AdminNavItem = {
  id: AdminNavItemId;
  href: string;
  group: AdminNavGroup;
  /** null = any configured admin; "team" = team managers only. */
  requires: AdminPermission | "team" | null;
};

/** Only destinations that exist. Planned pages are added when they ship. */
export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { id: "dashboard", href: adminRoutes.dashboard, group: "overview", requires: null },
  { id: "subjects", href: adminRoutes.subjects, group: "learning", requires: "content.view" },
  { id: "topics", href: adminRoutes.topics, group: "learning", requires: "content.view" },
  { id: "questions", href: adminRoutes.questions, group: "learning", requires: "content.view" },
  { id: "team", href: adminRoutes.team, group: "people", requires: "team" },
  { id: "support", href: adminRoutes.support, group: "operations", requires: "support.view" },
  { id: "audit", href: adminRoutes.audit, group: "system", requires: "audit.view" },
];

export function canSeeNavItem(item: AdminNavItem, access: AdminAccess | null) {
  if (!access || access.status !== "active") return item.id === "dashboard";
  if (item.requires === null) return true;
  if (item.requires === "team") return canManageTeam(access);
  return hasAdminPermission(access, item.requires);
}

export function adminNavGroups(access: AdminAccess | null) {
  return ADMIN_NAV_GROUPS.map((group) => ({
    group,
    items: ADMIN_NAV_ITEMS.filter((item) => item.group === group && canSeeNavItem(item, access)),
  })).filter((entry) => entry.items.length > 0);
}

export function isAdminNavActive(pathname: string, href: string) {
  if (href === adminRoutes.dashboard) return pathname === href || pathname.startsWith("/dev/admin-dashboard");
  if (href === adminRoutes.team && pathname.startsWith("/dev/admin-team")) return true;
  if (href === adminRoutes.support && pathname.startsWith("/dev/admin-support")) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function activeAdminNavItem(pathname: string) {
  return ADMIN_NAV_ITEMS.find((item) => isAdminNavActive(pathname, item.href)) ?? null;
}
