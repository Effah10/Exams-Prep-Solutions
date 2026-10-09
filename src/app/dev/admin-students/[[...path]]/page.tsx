import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { AdminStudentRecordView } from "@/components/admin/students/admin-student-record-view";
import { AdminStudentsDirectory } from "@/components/admin/students/admin-students-directory";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { STUDENT_PAGE_SIZE, parseStudentFilters } from "@/lib/admin/student-directory";
import {
  type AdminStudentDetail,
  type AdminStudentRecord,
  type AdminStudentSummary,
  type StudentAccess,
} from "@/lib/admin/student-access";

/**
 * Development-only Students fixture (no auth, no database). Actions return "forbidden".
 * /dev/admin-students            directory (GET filters and paging work on the fixture rows)
 * /dev/admin-students/<id>       record   ?as=viewer (students.view only)  ?theme=dark
 */
export default async function AdminStudentsDevPreview({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!allowDevFixtures()) notFound();
  const [{ path = [] }, query] = await Promise.all([params, searchParams]);
  const viewer = query.as === "viewer";
  const access = adminFixtureAccess("super");
  const t = await getTranslations("admin.levels");
  const basePath = "/dev/admin-students";

  let body;
  if (path.length === 0) {
    const filters = parseStudentFilters(query);
    const matched = [...STUDENTS, ...GENERATED].filter((s) => {
      const q = filters.q.toLowerCase();
      return (
        (!q || s.fullName.toLowerCase().includes(q) || (s.email ?? "").toLowerCase().includes(q)) &&
        (filters.access === "all" || s.access.entitled === (filters.access === "active")) &&
        (filters.status === "all" || s.isActive === (filters.status === "active")) &&
        (!filters.candidate || s.candidateType === filters.candidate) &&
        (!filters.country || s.countryCode === filters.country)
      );
    }).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
    const pageCount = Math.max(1, Math.ceil(matched.length / STUDENT_PAGE_SIZE));
    const page = Math.min(filters.page, pageCount);
    const items = matched.slice((page - 1) * STUDENT_PAGE_SIZE, page * STUDENT_PAGE_SIZE);
    body = (
      <AdminStudentsDirectory
        directory={{ items, total: matched.length, limit: STUDENT_PAGE_SIZE, page, pageCount, countries: ["GH", "NG", "SL"], candidateTypes: ["school", "private"], filtersAvailable: true }}
        filters={filters}
        basePath={basePath}
      />
    );
  } else {
    const summary = STUDENTS.find((s) => s.id === path[0]);
    if (!summary || path.length > 1) notFound();
    const detail: AdminStudentDetail = {
      student: {
        id: summary.id,
        fullName: summary.fullName,
        email: summary.email,
        countryCode: summary.countryCode,
        candidateType: summary.candidateType ?? null,
        schoolName: summary.candidateType === "school" ? "Accra Academy" : null,
        isActive: summary.isActive,
        createdAt: summary.createdAt,
      },
      access: summary.access,
      history: summary.access.subscriptionId
        ? [{ id: "h1", planId: "p1", planName: summary.access.planName ?? "", planSlug: "termly", status: summary.access.status ?? "active", source: summary.access.source ?? "admin", startsAt: "2026-09-01T09:00:00Z", expiresAt: summary.access.expiresAt ?? "", cancelledAt: null, createdAt: "2026-09-01T09:00:00Z" }]
        : [],
      plans: [{ id: "p1", name: "Termly", slug: "termly", billingInterval: "term", currency: "GHS", price: 120 }],
      canManage: !viewer,
    };
    const record: AdminStudentRecord = {
      phone: "+233241234567",
      avatarUrl: null,
      updatedAt: "2026-10-02T12:30:00Z",
      lastSignInAt: summary.isActive ? "2026-10-08T18:04:00Z" : null,
      emailConfirmedAt: "2026-08-14T10:00:00Z",
      learning: { total: 14, inProgress: 2, completed: 12, learn: 9, pastPaper: 3, mock: 2 },
      canEdit: !viewer,
      canDelete: !viewer,
      deletionBlockers: viewer ? null : { attempts: 14, subscriptions: 1, payments: 0, supportTickets: 2, supportReplies: 3, aiUsage: 0, accessChanges: 1 },
    };
    body = (
      <AdminStudentRecordView
        detail={detail}
        record={record}
        profile={{ phone: record.phone }}
        learning={{
          status: "ok",
          total: 14,
          inProgress: 2,
          completed: 12,
          recent: [
            { id: "a1", subjectName: "Core Mathematics", mode: "mock", status: "submitted", at: "2026-10-08T17:40:00Z", percentage: 72 },
            { id: "a2", subjectName: "Integrated Science", mode: "past_paper", status: "in_progress", at: "2026-10-07T15:10:00Z", percentage: null },
            { id: "a3", subjectName: "English Language", mode: "learn", status: "auto_submitted", at: "2026-10-05T09:22:00Z", percentage: 55 },
          ],
        }}
        support={
          viewer
            ? { status: "hidden" }
            : {
                status: "ok",
                openCount: 1,
                tickets: [
                  { id: "t1", reference: "EPS-1042", subject: "Mock timer stopped early", status: "open", updatedAt: "2026-10-08T11:00:00Z" },
                  { id: "t2", reference: "EPS-0987", subject: "Payment receipt", status: "resolved", updatedAt: "2026-09-20T08:15:00Z" },
                ],
              }
        }
      />
    );
  }

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES.super}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={query.theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      {body}
    </AdminShell>
  );
}

const none: StudentAccess = {
  entitled: false, subscriptionId: null, planId: null, planName: null, planSlug: null, status: null, source: null,
  startsAt: null, expiresAt: null, cancelledAt: null, providerManaged: false, manual: false,
};
const manual = (expiresAt: string): StudentAccess => ({
  entitled: true, subscriptionId: "s1", planId: "p1", planName: "Termly", planSlug: "termly", status: "active", source: "admin",
  startsAt: "2026-09-01T09:00:00Z", expiresAt, cancelledAt: null, providerManaged: false, manual: true,
});

const STUDENTS: AdminStudentSummary[] = [
  { id: "f1000000-0000-4000-8000-000000000001", fullName: "Ama Owusu", email: "ama.owusu@example.test", countryCode: "GH", candidateType: "school", avatarUrl: null, isActive: true, createdAt: "2026-08-14T10:00:00Z", access: manual("2026-12-20T23:59:59Z") },
  { id: "f1000000-0000-4000-8000-000000000002", fullName: "Chinedu Okafor", email: "chinedu.okafor@example.test", countryCode: "NG", candidateType: "private", avatarUrl: null, isActive: true, createdAt: "2026-09-02T08:30:00Z", access: none },
  { id: "f1000000-0000-4000-8000-000000000003", fullName: "Fatmata Kamara", email: "fatmata.kamara@example.test", countryCode: "SL", candidateType: "school", avatarUrl: null, isActive: false, createdAt: "2026-07-21T14:00:00Z", access: none },
  { id: "f1000000-0000-4000-8000-000000000004", fullName: "Kwesi Appiah-Danquah Mensimah", email: "kwesi.appiah.danquah.long.address@example.test", countryCode: "GH", candidateType: "private", avatarUrl: null, isActive: true, createdAt: "2026-10-01T16:45:00Z", access: manual("2026-10-31T23:59:59Z") },
];

// Same created_at in pairs so the id tie breaker decides order across page boundaries.
const GENERATED: AdminStudentSummary[] = Array.from({ length: 116 }, (_, i) => ({
  id: `f2000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
  fullName: `Fixture Student ${String(i + 1).padStart(3, "0")}`,
  email: `fixture.student.${i + 1}@example.test`,
  countryCode: ["GH", "NG", "SL"][i % 3],
  candidateType: i % 2 ? "private" : "school",
  avatarUrl: null,
  isActive: i % 9 !== 0,
  createdAt: new Date(Date.UTC(2026, 5, 1) + Math.floor(i / 2) * 86400000).toISOString(),
  access: i % 4 === 0 ? manual("2026-12-31T23:59:59Z") : none,
}));
