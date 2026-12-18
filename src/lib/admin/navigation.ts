import { adminRoutes } from "../constants/routes.ts";
import {
  canManageTeam,
  hasAdminPermission,
  hasContentDraftWrite,
  type AdminAccess,
  type AdminPermission,
} from "./permissions.ts";

export const ADMIN_NAV_GROUPS = ["overview", "learning", "people", "operations", "system"] as const;
export type AdminNavGroup = (typeof ADMIN_NAV_GROUPS)[number];

export type AdminNavItemId = "dashboard" | "subjects" | "questions" | "examPapers" | "tutorSources" | "tutorAnswer" | "students" | "theoryMarking" | "rankings" | "team" | "support" | "audit" | "payments" | "promotions";

export type AdminRouteRequirement = AdminPermission | "team" | "content.draftWrite" | null;

export type AdminNavItem = {
  id: AdminNavItemId;
  href: string;
  group: AdminNavGroup;
  /** null = any configured admin; "team" = team managers only; "content.draftWrite" = edit or contribute. */
  requires: AdminRouteRequirement;
};

/** Only destinations that exist. Planned pages are added when they ship. */
export const ADMIN_NAV_ITEMS: readonly AdminNavItem[] = [
  { id: "dashboard", href: adminRoutes.dashboard, group: "overview", requires: null },
  { id: "subjects", href: adminRoutes.subjects, group: "learning", requires: "content.edit" },
  { id: "questions", href: adminRoutes.questions, group: "learning", requires: "content.view" },
  { id: "examPapers", href: adminRoutes.examPapers, group: "learning", requires: "content.view" },
  { id: "tutorSources", href: adminRoutes.tutorSources, group: "learning", requires: "content.edit" },
  { id: "tutorAnswer", href: adminRoutes.tutorAnswer, group: "learning", requires: "content.edit" },
  { id: "students", href: adminRoutes.students, group: "people", requires: "students.view" },
  { id: "theoryMarking", href: adminRoutes.theoryMarking, group: "people", requires: "assessments.mark" },
  { id: "rankings", href: adminRoutes.rankings, group: "people", requires: "rankings.moderate" },
  { id: "team", href: adminRoutes.team, group: "people", requires: "team" },
  { id: "support", href: adminRoutes.support, group: "operations", requires: "support.view" },
  { id: "payments", href: adminRoutes.payments, group: "operations", requires: "payments.view" },
  { id: "promotions", href: adminRoutes.promotions, group: "operations", requires: "payments.view" },
  { id: "audit", href: adminRoutes.audit, group: "system", requires: "audit.view" },
];

function meetsRequirement(access: AdminAccess, requires: Exclude<AdminRouteRequirement, null>) {
  if (requires === "team") return canManageTeam(access);
  if (requires === "content.draftWrite") return hasContentDraftWrite(access);
  return hasAdminPermission(access, requires);
}

export function canSeeNavItem(item: AdminNavItem, access: AdminAccess | null) {
  if (!access || access.status !== "active") return item.id === "dashboard";
  if (item.requires === null) return true;
  return meetsRequirement(access, item.requires);
}

export function adminNavGroups(access: AdminAccess | null) {
  return ADMIN_NAV_GROUPS.map((group) => ({
    group,
    items: ADMIN_NAV_ITEMS.filter((item) => item.group === group && canSeeNavItem(item, access)),
  })).filter((entry) => entry.items.length > 0);
}

const ROUTE_ID = "[A-Za-z0-9-]{1,64}";

/** Every real admin page and the permission its server gate enforces. Order matters: `/new` before `[id]`. */
const ADMIN_ROUTE_RULES: readonly { pattern: RegExp; requires: AdminRouteRequirement }[] = [
  { pattern: /^\/admin\/dashboard$/, requires: null },
  { pattern: /^\/admin\/(subjects|topics)\/new$/, requires: "content.edit" },
  { pattern: /^\/admin\/questions\/new$/, requires: "content.draftWrite" },
  { pattern: /^\/admin\/questions\/batch$/, requires: "content.draftWrite" },
  { pattern: /^\/admin\/questions\/import(\/[A-Za-z0-9-]+)?$/, requires: "content.view" },
  { pattern: /^\/admin\/exam-papers\/new$/, requires: "content.draftWrite" },
  { pattern: /^\/admin\/tutor-sources\/new$/, requires: "content.edit" },
  { pattern: /^\/admin\/tutor-sources\/original\/[A-Za-z0-9-]+$/, requires: "content.edit" },
  { pattern: /^\/admin\/tutor-sources(\/[A-Za-z0-9-]+)?$/, requires: "content.edit" },
  { pattern: /^\/admin\/tutor-answer$/, requires: "content.edit" },
  { pattern: new RegExp(`^/admin/exam-papers(/${ROUTE_ID})?$`), requires: "content.view" },
  { pattern: new RegExp(`^/admin/(subjects|topics)(/${ROUTE_ID})?$`), requires: "content.edit" },
  { pattern: new RegExp(`^/admin/questions(/${ROUTE_ID})?$`), requires: "content.view" },
  { pattern: new RegExp(`^/admin/students(/${ROUTE_ID})?$`), requires: "students.view" },
  { pattern: new RegExp(`^/admin/theory-marking(/${ROUTE_ID})?$`), requires: "assessments.mark" },
  { pattern: /^\/admin\/rankings$/, requires: "rankings.moderate" },
  { pattern: new RegExp(`^/admin/support(/tickets/${ROUTE_ID})?$`), requires: "support.view" },
  { pattern: /^\/admin\/team$/, requires: "team" },
  { pattern: /^\/admin\/audit$/, requires: "audit.view" },
  { pattern: /^\/admin\/payments$/, requires: "payments.view" },
  { pattern: /^\/admin\/promotions$/, requires: "payments.view" },
];

function normalizeAdminPath(pathname: string) {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/** `undefined` means the path is not an admin page (including bare `/admin`, which only redirects). */
export function adminRouteRequirement(pathname: string): AdminRouteRequirement | undefined {
  const path = normalizeAdminPath(pathname);
  return ADMIN_ROUTE_RULES.find((rule) => rule.pattern.test(path))?.requires;
}

export function isKnownAdminRoute(pathname: string) {
  return adminRouteRequirement(pathname) !== undefined;
}

export function canOpenAdminRoute(pathname: string, access: AdminAccess | null) {
  const requires = adminRouteRequirement(pathname);
  if (requires === undefined || !access || access.status !== "active") return false;
  if (requires === null) return true;
  return meetsRequirement(access, requires);
}

export function isAdminNavActive(pathname: string, href: string) {
  if (href === adminRoutes.dashboard) return pathname === href || pathname.startsWith("/dev/admin-dashboard");
  if (href === adminRoutes.team && pathname.startsWith("/dev/admin-team")) return true;
  if (href === adminRoutes.support && pathname.startsWith("/dev/admin-support")) return true;
  if (href === adminRoutes.tutorSources && pathname.startsWith("/dev/admin-tutor-sources")) return true;
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function activeAdminNavItem(pathname: string) {
  return ADMIN_NAV_ITEMS.find((item) => isAdminNavActive(pathname, item.href)) ?? null;
}
