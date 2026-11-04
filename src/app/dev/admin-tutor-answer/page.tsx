import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminShell } from "@/components/admin/admin-shell";
import { TutorAnswerPilot } from "@/components/admin/tutor/tutor-answer-pilot";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { TUTOR_ANSWER_FIXTURE_SUBJECT } from "@/lib/tutor/answer/fixtures";
import type { TutorAnswerErrorCode, TutorAnswerResult } from "@/lib/tutor/answer/types";

/**
 * Screen fixture for the tutor answer layout. It does not read the database and Ask does not call a provider.
 * ?state=answer|insufficient|limit|unknown|provider  ?theme=dark
 */
const ANSWER: TutorAnswerResult = {
  status: "answered",
  answerMode: "source_supported",
  answer: "Plants make food using light in their leaves.\n\nThis sentence is a synthetic fixture for the screen. It is not a curriculum document.",
  answerVerified: false,
  citations: [
    {
      versionId: "fixture-version-teach",
      sectionId: "fixture-teach-1",
      documentTitle: "Synthetic plant teaching note",
      provenanceLabel: "Synthetic tutor answer fixture",
      resourceKind: "teaching_explanation",
      sectionLabel: "Leaves",
      pageStart: 2,
      pageEnd: 3,
      countryCode: "GH",
      curriculumCode: "wassce",
      subjectId: TUTOR_ANSWER_FIXTURE_SUBJECT,
      levelCode: "shs",
      languageCode: "en",
      versionNumber: 1,
      excerpt:
        "SYNTHETIC_TEACHING Plants make food using light in their leaves. This is a local test fixture, not a curriculum file. The passage stays closed until it is opened.",
    },
  ],
  syllabusContext: [],
  externalCitations: [],
  supplementaryAnswer: null,
  insufficientReason: null,
  contentConflictSuspected: false,
  providerCalled: false,
  limitations: [],
};

const INSUFFICIENT: TutorAnswerResult = {
  ...ANSWER,
  status: "insufficient_evidence",
  answerMode: "insufficient_evidence",
  answer: null,
  citations: [],
  supplementaryAnswer: null,
  insufficientReason: "no_approved_match",
  contentConflictSuspected: false,
};

export default async function AdminTutorAnswerDevPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (!allowDevFixtures()) notFound();
  const params = await searchParams;
  const state = typeof params.state === "string" ? params.state : "answer";
  const access = adminFixtureAccess("super");
  const t = await getTranslations("admin.levels");
  const error: TutorAnswerErrorCode | null =
    state === "limit" ? "limit" : state === "unknown" ? "unknown_outcome" : state === "provider" ? "provider_error" : null;
  const result = state === "insufficient" ? INSUFFICIENT : state === "answer" ? ANSWER : null;

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES.super}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={params.theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      <TutorAnswerPilot
        fixture
        configured
        subjects={[{ id: TUTOR_ANSWER_FIXTURE_SUBJECT, name: "Integrated Science" }]}
        initialResult={result}
        initialError={error}
      />
    </AdminShell>
  );
}
