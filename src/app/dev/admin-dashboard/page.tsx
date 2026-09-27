import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import {
  ADMIN_FIXTURE_NAMES,
  adminFixtureAccess,
  allowDevFixtures,
  parseAdminFixturePersona,
} from "@/app/dev/_fixtures/admin";
import { AdminDashboardView } from "@/components/admin/admin-dashboard-view";
import { AdminShell } from "@/components/admin/admin-shell";
import type { DashboardResult } from "@/lib/admin/dashboard";
import type { DashboardSummary } from "@/lib/admin/dashboard-summary";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { hasAdminPermission, type AdminAccess } from "@/lib/admin/permissions";

/**
 * Development-only admin dashboard fixture (no auth, no database).
 * ?as=super|client|support  ?theme=dark  ?state=error|empty|fresh|partial
 * Figures mimic what admin_dashboard_summary() returns for each permission set.
 */
export default async function AdminDashboardDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ as?: string; theme?: string; state?: string }>;
}) {
  if (!allowDevFixtures()) notFound();

  const params = await searchParams;
  const persona = parseAdminFixturePersona(params.as);
  const access = adminFixtureAccess(persona);
  const theme = params.theme === "dark" ? "dark" : "light";
  const t = await getTranslations("admin.levels");
  const scope = adminScopeLabel(access, t("tabtech"));

  const now = new Date("2026-09-27T12:00:00.000Z");
  const source =
    params.state === "empty"
      ? EMPTY_SUMMARY
      : params.state === "fresh"
        ? FRESH_SUMMARY
        : params.state === "partial"
          ? { ...FIXTURE_SUMMARY, registeredStudents: undefined }
          : FIXTURE_SUMMARY;
  const result: DashboardResult = params.state === "error" ? { ok: false } : { ok: true, summary: filterSummary(source, access) };

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={scope}
      theme={theme}
      navGroups={adminNavGroups(access)}
    >
      <AdminDashboardView access={access} result={result} now={now} />
    </AdminShell>
  );
}

function filterSummary(source: DashboardSummary, access: AdminAccess): DashboardSummary {
  const out: DashboardSummary = {};
  if (hasAdminPermission(access, "students.view")) out.registeredStudents = source.registeredStudents;
  if (hasAdminPermission(access, "payments.view")) {
    out.activePaidSubscriptions = source.activePaidSubscriptions;
    out.activeTrials = source.activeTrials;
  }
  if (hasAdminPermission(access, "content.view")) {
    out.publishedQuestions = source.publishedQuestions;
    out.draftQuestions = source.draftQuestions;
    out.contentBySubject = source.contentBySubject;
  }
  if (hasAdminPermission(access, "support.view")) {
    out.awaitingStaffReply = source.awaitingStaffReply;
    out.needsAttention = source.needsAttention;
  }
  if (hasAdminPermission(access, "audit.view")) out.recentActivity = source.recentActivity;
  return out;
}

const EMPTY_SUMMARY: DashboardSummary = {
  registeredStudents: 0,
  activePaidSubscriptions: 0,
  activeTrials: 0,
  publishedQuestions: 0,
  draftQuestions: 0,
  contentBySubject: [],
  awaitingStaffReply: 0,
  needsAttention: [],
  recentActivity: [],
};

const FIXTURE_SUMMARY: DashboardSummary = {
  registeredStudents: 12,
  activePaidSubscriptions: 0,
  activeTrials: 3,
  publishedQuestions: 18,
  draftQuestions: 7,
  contentBySubject: [
    { id: "s1", name: "Core Mathematics", published: 8, drafts: 2 },
    { id: "s2", name: "English Language", published: 6, drafts: 3 },
    { id: "s3", name: "Integrated Science", published: 4, drafts: 2 },
  ],
  awaitingStaffReply: 2,
  needsAttention: [
    {
      id: "11111111-1111-4111-8111-111111111101",
      reference: "EPS-T-A1B2C3D4",
      subject: "Profile photo will not save",
      category: "technical",
      status: "open",
      priority: "high",
      waitingSince: "2026-09-26T09:10:00.000Z",
    },
    {
      id: "11111111-1111-4111-8111-111111111102",
      reference: "EPS-T-E5F6G7H8",
      subject: "Question about shared Ghana catalogue",
      category: "content",
      status: "in_progress",
      priority: "medium",
      waitingSince: "2026-09-27T08:40:00.000Z",
    },
  ],
  recentActivity: [
    { id: "a1", action: "publish_question", entityType: "questions", createdAt: "2026-09-27T11:20:00.000Z", actorName: "Adjoa Owusu" },
    { id: "a2", action: "create_admin_invitation", entityType: "admin_invitations", createdAt: "2026-09-27T10:05:00.000Z", actorName: "Adjoa Owusu" },
    { id: "a3", action: "update_topic", entityType: "topics", createdAt: "2026-09-26T16:45:00.000Z", actorName: "Kofi Mensah" },
    { id: "a4", action: "update_admin_permissions", entityType: "admin_memberships", createdAt: "2026-09-26T14:00:00.000Z", actorName: "Kofi Mensah" },
    { id: "a5", action: "create_support_reply", entityType: "support_tickets", createdAt: "2026-09-25T15:30:00.000Z", actorName: "Yaw Boateng" },
    { id: "a6", action: "create_support_internal_note", entityType: "support_tickets", createdAt: "2026-09-25T15:10:00.000Z", actorName: "Yaw Boateng" },
  ],
};

/** Mirrors a newly launched platform: subjects exist, no questions or tickets yet. */
const FRESH_SUMMARY: DashboardSummary = {
  ...EMPTY_SUMMARY,
  registeredStudents: 5,
  contentBySubject: [
    { id: "f1", name: "English Language", published: 0, drafts: 0 },
    { id: "f2", name: "Integrated Science", published: 0, drafts: 0 },
    { id: "f3", name: "Mathematics", published: 0, drafts: 0 },
    { id: "f4", name: "Social Studies", published: 0, drafts: 0 },
  ],
  recentActivity: [
    { id: "r1", action: "bootstrap_admin_membership", entityType: "admin_memberships", createdAt: "2026-09-27T10:40:00.000Z", actorName: "Kofi Mensah" },
    { id: "r2", action: "create_support_reply", entityType: "support_tickets", createdAt: "2026-09-25T09:00:00.000Z", actorName: "Kofi Mensah" },
    { id: "r3", action: "update_support_ticket", entityType: "support_tickets", createdAt: "2026-09-25T08:55:00.000Z", actorName: "Kofi Mensah" },
    { id: "r4", action: "reassign_support_ticket", entityType: "support_tickets", createdAt: "2026-09-24T08:55:00.000Z", actorName: null },
  ],
};
