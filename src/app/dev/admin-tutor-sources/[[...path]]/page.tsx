import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures, parseAdminFixturePersona } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { TutorBulkDismissFixture } from "@/components/admin/tutor/tutor-bulk-dismiss-fixture";
import { TutorCurriculumContinuationFixture, TutorDeskFixture } from "@/components/admin/tutor/tutor-desk-fixture";
import { TutorSourceList } from "@/components/admin/tutor/tutor-source-list";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { parseTutorSourceFilters, parseTutorSourcePage, tutorSourceOffset, TUTOR_SOURCE_PAGE_SIZE } from "@/lib/tutor/knowledge/desk-state.ts";
import type { TutorSourceListItem } from "@/lib/tutor/knowledge/desk-parse.ts";

const ENGLISH = "11111111-1111-4111-8111-111111111111";
const MATHS = "22222222-2222-4222-8222-222222222222";
const SOCIAL = "33333333-3333-4333-8333-333333333333";
const SCIENCE = "44444444-4444-4444-8444-444444444444";

/** Fixture rows only. They are not stored and they are not real curriculum documents. */
const FIXTURE_ROWS: TutorSourceListItem[] = [
  row(1, "Fixture English curriculum", ENGLISH, "syllabus_objective", "approved", "en"),
  {
    ...row(5, "LM additional mathematics section 1 TV", MATHS, "teaching_explanation", "draft", "en"),
    draftNumber: 2,
    approvedVersionId: "f0540000-0000-4000-8000-0000000000a5",
    approvedNumber: 1,
    mixedStatus: true,
    curriculumFileId: "f0540000-0000-4000-8000-000000000015",
    rangeStart: 1,
    rangeEnd: 78,
    rangeCount: 2,
    extractedCoverage: { start: 1, end: 78, pages: Array.from({ length: 78 }, (_, i) => i + 1), gaps: [], complete: true },
    approvedCoverage: { start: 41, end: 78, pages: Array.from({ length: 38 }, (_, i) => i + 41), gaps: [], complete: false },
    fragments: [
      { originalId: "f0540000-0000-4000-8000-000000000051", sourceId: "f0540000-0000-4000-8000-000000000005", rangeStart: 1, rangeEnd: 40, status: "draft", details: "saved" },
      { originalId: "f0540000-0000-4000-8000-000000000052", sourceId: "f0540000-0000-4000-8000-000000000005", rangeStart: 41, rangeEnd: 78, status: "approved", details: "saved" },
    ],
  },
  {
    ...row(6, "LM Geography Section 3", SOCIAL, "teaching_explanation", "draft", "en"),
    subjectId: "55555555-5555-4555-8555-555555555555",
    draftNumber: 2,
    approvedVersionId: "f0540000-0000-4000-8000-0000000000a6",
    approvedNumber: 1,
    mixedStatus: true,
    curriculumFileId: "f0540000-0000-4000-8000-000000000016",
    rangeStart: 1,
    rangeEnd: 43,
    rangeCount: 2,
    extractedCoverage: { start: 1, end: 43, pages: Array.from({ length: 43 }, (_, i) => i + 1), gaps: [], complete: true },
    approvedCoverage: { start: 41, end: 43, pages: [41, 42, 43], gaps: [], complete: false },
    fragments: [
      { originalId: "f0540000-0000-4000-8000-000000000061", sourceId: "f0540000-0000-4000-8000-000000000006", rangeStart: 1, rangeEnd: 40, status: "draft", details: "saved" },
      { originalId: "f0540000-0000-4000-8000-000000000062", sourceId: "f0540000-0000-4000-8000-000000000006", rangeStart: 41, rangeEnd: 43, status: "approved", details: "saved" },
    ],
  },
  row(2, "Fixture mathematics syllabus", MATHS, "syllabus_objective", "approved", "en"),
  row(3, "Fixture social studies notes", SOCIAL, "teaching_explanation", "draft", "en"),
  row(4, "Fixture science teaching notes", SCIENCE, "teaching_explanation", "draft", "fr"),
];

function row(index: number, title: string, subjectId: string, kind: TutorSourceListItem["resourceKind"], status: TutorSourceListItem["status"], language: string): TutorSourceListItem {
  return {
    sourceId: `f0540000-0000-4000-8000-${index.toString(16).padStart(12, "0")}`,
    documentTitle: title,
    countryCode: "GH",
    curriculumCode: "wassce",
    subjectId,
    levelCode: "shs",
    languageCode: language,
    resourceKind: kind,
    status,
    draftVersionId: status === "draft" ? `f0540000-0000-4000-8000-${index.toString(16).padStart(12, "0")}` : null,
    draftNumber: status === "draft" ? 1 : null,
    draftSha: status === "draft" ? `${index.toString(16).padStart(2, "0")}${"a".repeat(62)}` : null,
    approvedVersionId: status === "approved" ? "f0540000-0000-4000-8000-0000000000a1" : null,
    approvedNumber: status === "approved" ? 1 : null,
    originalId: null,
    originalFilename: `${title}.txt`,
    originalSha256: null,
    originalByteSize: null,
    rangeStart: null,
    rangeEnd: null,
    curriculumFileId: null,
    details: null,
    rowKind: "source",
  };
}

/**
 * Fixture only. No database and no original-file bytes.
 * /dev/admin-tutor-sources
 * /dev/admin-tutor-sources/edit?as=viewer
 */
export default async function TutorDeskDevPreview({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!allowDevFixtures()) notFound();
  const [{ path = [] }, query] = await Promise.all([params, searchParams]);
  const persona = parseAdminFixturePersona(typeof query.as === "string" ? query.as : undefined);
  const access = adminFixtureAccess(persona === "viewer" ? "viewer" : "super");
  const t = await getTranslations("admin.levels");
  const basePath = "/dev/admin-tutor-sources";
  const filters = parseTutorSourceFilters(query);
  const page = parseTutorSourcePage(typeof query.page === "string" ? query.page : undefined);
  const matched = FIXTURE_ROWS.filter((item) => {
    const title = `${item.documentTitle ?? ""} ${item.originalFilename ?? ""}`.toLowerCase();
    return (!filters.status || item.status === filters.status)
      && (!filters.subject || item.subjectId === filters.subject)
      && (!filters.kind || item.resourceKind === filters.kind)
      && (!filters.language || item.languageCode === filters.language)
      && (!filters.country || item.countryCode === filters.country)
      && (!filters.curriculum || item.curriculumCode === filters.curriculum)
      && (!filters.level || item.levelCode === filters.level)
      && (!filters.q || title.includes(filters.q.toLowerCase()));
  });
  const offset = tutorSourceOffset(page);
  if (matched.length > 0 && offset >= matched.length && page > 1) {
    const last = Math.ceil(matched.length / TUTOR_SOURCE_PAGE_SIZE);
    const next = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) next.set(key, value);
    if (last > 1) next.set("page", String(last));
    redirect(next.size ? `${basePath}?${next}` : basePath);
  }
  const labelRows: TutorSourceListItem[] = query.labels === "1" ? [
    { ...row(11, "Fixture mathematics batch", MATHS, "syllabus_objective", "draft", "en"), originalId: "f0540000-0000-4000-8000-000000000301", rangeStart: 301, rangeEnd: 340, curriculumFileId: "f0540000-0000-4000-8000-000000000058", details: "saved", rowKind: "source" },
    { ...row(12, "Fixture mathematics batch", MATHS, "syllabus_objective", "staged", "en"), sourceId: null, originalId: "f0540000-0000-4000-8000-000000000341", rangeStart: 341, rangeEnd: 380, curriculumFileId: "f0540000-0000-4000-8000-000000000058", details: "unsaved", rowKind: "batch" },
    { ...row(13, "Fixture spare pdf", MATHS, null, "staged", "en"), sourceId: null, documentTitle: null, originalFilename: "fixture-spare.pdf", rangeStart: null, rangeEnd: null, curriculumFileId: "f0540000-0000-4000-8000-000000000099", details: "none", rowKind: "unused" },
  ] : [];
  const body = query.curriculum === "1" ? (
    <TutorCurriculumContinuationFixture unused={query.unused === "1"} />
  ) : path[0] === "import" ? (
    <TutorBulkDismissFixture />
  ) : path[0] === "edit" ? (
    <TutorDeskFixture
      canEdit={hasAdminPermission(access, "content.edit")}
      canPublish={hasAdminPermission(access, "content.publish")}
      basePath={basePath}
      blank={query.blank === "1"}
      pdf={query.pdf === "1"}
      continued={query.continue === "1"}
    />
  ) : (
    <TutorSourceList
      items={[...matched.slice(offset, offset + TUTOR_SOURCE_PAGE_SIZE), ...labelRows]}
      total={matched.length + labelRows.length}
      page={page}
      filters={filters}
      subjects={[
        { id: ENGLISH, name: "English Language" },
        { id: MATHS, name: "Mathematics (Elective)" },
        { id: SOCIAL, name: "Social Studies" },
        { id: SCIENCE, name: "Integrated Science" },
        { id: "55555555-5555-4555-8555-555555555555", name: "Geography" },
      ]}
      basePath={basePath}
      canEdit={hasAdminPermission(access, "content.edit")}
      canPublish={hasAdminPermission(access, "content.publish")}
      failed={query.fail === "1"}
    />
  );

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona === "viewer" ? "viewer" : "super"]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={query.theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      {body}
    </AdminShell>
  );
}
