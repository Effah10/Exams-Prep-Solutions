import { canManageTeam, hasAdminPermission, type AdminAccess, type AdminPermission } from "./permissions.ts";
import type { DashboardSubjectContent, DashboardSummary } from "./dashboard-summary.ts";

export type DashboardMetricId = "students" | "paid" | "published" | "awaiting";

export type DashboardMetric =
  | { id: DashboardMetricId; state: "value"; value: number; secondary: number | null }
  | { id: DashboardMetricId; state: "unavailable" };

const METRIC_SOURCES: readonly {
  id: DashboardMetricId;
  permission: AdminPermission;
  value: keyof DashboardSummary;
  secondary: keyof DashboardSummary | null;
}[] = [
  { id: "students", permission: "students.view", value: "registeredStudents", secondary: null },
  { id: "paid", permission: "payments.view", value: "activePaidSubscriptions", secondary: "activeTrials" },
  { id: "published", permission: "content.view", value: "publishedQuestions", secondary: "draftQuestions" },
  { id: "awaiting", permission: "support.view", value: "awaitingStaffReply", secondary: null },
];

/**
 * One metric per permitted figure. A figure the account may see but that did not load
 * is "unavailable", never a zero; figures outside the account's permissions are omitted.
 */
export function dashboardMetrics(access: AdminAccess, summary: DashboardSummary | null): DashboardMetric[] {
  return METRIC_SOURCES.filter((source) => hasAdminPermission(access, source.permission)).map((source) => {
    const value = summary?.[source.value];
    if (typeof value !== "number") return { id: source.id, state: "unavailable" };
    const secondary = source.secondary ? summary?.[source.secondary] : null;
    return { id: source.id, state: "value", value, secondary: typeof secondary === "number" ? secondary : null };
  });
}

export type DashboardSections = { attention: boolean; content: boolean; activity: boolean };

export function dashboardSections(access: AdminAccess): DashboardSections {
  return {
    attention: hasAdminPermission(access, "support.view"),
    content: hasAdminPermission(access, "content.view"),
    activity: hasAdminPermission(access, "audit.view"),
  };
}

export type DashboardActionId = "addQuestion" | "subjects" | "support" | "team" | "audit";

export type DashboardPrimaryActionId = Extract<DashboardActionId, "addQuestion" | "support" | "team">;

export function dashboardPrimaryAction(access: AdminAccess): DashboardPrimaryActionId | null {
  if (hasAdminPermission(access, "content.edit")) return "addQuestion";
  if (hasAdminPermission(access, "support.view")) return "support";
  if (canManageTeam(access)) return "team";
  return null;
}

/**
 * The few most useful permitted shortcuts. Skips the heading's primary action and
 * destinations already linked from a visible panel, so the sidebar is not repeated.
 */
export function dashboardQuickActions(access: AdminAccess, limit = 3): DashboardActionId[] {
  const primary = dashboardPrimaryAction(access);
  const sections = dashboardSections(access);
  const candidates: [DashboardActionId, boolean][] = [
    ["addQuestion", hasAdminPermission(access, "content.edit")],
    ["subjects", hasAdminPermission(access, "content.view")],
    ["team", canManageTeam(access)],
    ["support", hasAdminPermission(access, "support.view") && !sections.attention],
    ["audit", hasAdminPermission(access, "audit.view") && !sections.activity],
  ];
  return candidates
    .filter(([id, allowed]) => allowed && id !== primary)
    .map(([id]) => id)
    .slice(0, limit);
}

export type ContentStatus = "empty" | "draftsOnly" | "live";

export function contentStatus(row: Pick<DashboardSubjectContent, "published" | "drafts">): ContentStatus {
  if (row.published > 0) return "live";
  return row.drafts > 0 ? "draftsOnly" : "empty";
}

export const DASHBOARD_ACTIVITY_LIMIT = 5;
