/**
 * Shape of public.admin_dashboard_summary(). Each block is present only when
 * the database granted the matching permission, so an absent key means
 * "not permitted" and a zero means "permitted, nothing there".
 */

export type DashboardAttentionTicket = {
  id: string;
  reference: string;
  subject: string;
  category: string;
  status: string;
  priority: string;
  waitingSince: string;
};

export type DashboardSubjectContent = {
  id: string;
  name: string;
  published: number;
  drafts: number;
};

export type DashboardActivity = {
  id: string;
  action: string;
  entityType: string;
  createdAt: string;
  actorName: string | null;
};

export type DashboardSummary = {
  registeredStudents?: number;
  activePaidSubscriptions?: number;
  activeTrials?: number;
  publishedQuestions?: number;
  draftQuestions?: number;
  contentBySubject?: DashboardSubjectContent[];
  awaitingStaffReply?: number;
  needsAttention?: DashboardAttentionTicket[];
  recentActivity?: DashboardActivity[];
};

export const KNOWN_AUDIT_ACTIONS = [
  "create_subject",
  "update_subject",
  "activate_subject",
  "deactivate_subject",
  "create_topic",
  "update_topic",
  "activate_topic",
  "deactivate_topic",
  "create_question",
  "update_question",
  "publish_question",
  "archive_question",
  "draft_question",
  "create_admin_team",
  "create_admin_invitation",
  "revoke_admin_invitation",
  "accept_admin_invitation",
  "update_admin_permissions",
  "suspend_admin",
  "restore_admin",
  "change_admin_level",
  "bootstrap_admin_membership",
] as const;
export type KnownAuditAction = (typeof KNOWN_AUDIT_ACTIONS)[number];

export function isKnownAuditAction(value: string): value is KnownAuditAction {
  return (KNOWN_AUDIT_ACTIONS as readonly string[]).includes(value);
}

function count(value: unknown): number | undefined {
  const n = typeof value === "string" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.trunc(n) : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function list<T>(value: unknown, map: (row: Record<string, unknown>) => T | null): T[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((row): row is Record<string, unknown> => Boolean(row) && typeof row === "object")
    .map(map)
    .filter((row): row is T => row !== null);
}

export function parseDashboardSummary(raw: unknown): DashboardSummary {
  if (!raw || typeof raw !== "object") return {};
  const v = raw as Record<string, unknown>;
  const out: DashboardSummary = {};

  if ("registeredStudents" in v) out.registeredStudents = count(v.registeredStudents) ?? 0;
  if ("activePaidSubscriptions" in v) out.activePaidSubscriptions = count(v.activePaidSubscriptions) ?? 0;
  if ("activeTrials" in v) out.activeTrials = count(v.activeTrials) ?? 0;
  if ("publishedQuestions" in v) out.publishedQuestions = count(v.publishedQuestions) ?? 0;
  if ("draftQuestions" in v) out.draftQuestions = count(v.draftQuestions) ?? 0;
  if ("awaitingStaffReply" in v) out.awaitingStaffReply = count(v.awaitingStaffReply) ?? 0;

  const subjects = list(v.contentBySubject, (row) =>
    text(row.id) ? { id: text(row.id), name: text(row.name), published: count(row.published) ?? 0, drafts: count(row.drafts) ?? 0 } : null,
  );
  if (subjects) out.contentBySubject = subjects;

  const tickets = list(v.needsAttention, (row) =>
    text(row.id)
      ? {
          id: text(row.id),
          reference: text(row.reference),
          subject: text(row.subject),
          category: text(row.category),
          status: text(row.status),
          priority: text(row.priority),
          waitingSince: text(row.waiting_since),
        }
      : null,
  );
  if (tickets) out.needsAttention = tickets;

  const activity = list(v.recentActivity, (row) =>
    text(row.id)
      ? {
          id: text(row.id),
          action: text(row.action),
          entityType: text(row.entity_type),
          createdAt: text(row.created_at),
          actorName: typeof row.actor_name === "string" ? row.actor_name : null,
        }
      : null,
  );
  if (activity) out.recentActivity = activity;

  return out;
}
