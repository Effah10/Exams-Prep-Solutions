import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { PracticeErrorState } from "@/components/student/practice/practice-error-state";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { studentRoutes } from "@/lib/constants/routes";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import {
  studentPracticeAttemptHref,
  studentPracticeSetupHref,
} from "@/lib/student/practice/links";
import { loadPracticeSession } from "@/lib/student/practice/queries";
import { buildSharedStudentCatalogue } from "@/lib/student/subjects-catalogue";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPracticeResults") };
}

export default async function StudentPracticeResultsPage({
  params,
}: {
  params: Promise<{ attemptId: string }>;
}) {
  const { profile } = await requireStudent();
  const { attemptId } = await params;
  const t = await getTranslations("student.practice");
  const tCatalog = await getTranslations("public.subjects.catalog");

  const session = await loadPracticeSession(attemptId);
  if (session.status === "not_found") {
    notFound();
  }
  if (session.status === "error") {
    return <PracticeErrorState code={session.code} backHref={studentRoutes.subjects} />;
  }

  if (session.data.status === "in_progress") {
    redirect(studentPracticeAttemptHref(attemptId));
  }

  const published = await listPublicSubjects();
  const catalogue = buildSharedStudentCatalogue(
    profile.countryCode,
    published.map((row) => ({ id: row.id, slug: row.slug })),
  );
  const subject = catalogue.subjects.find((entry) => entry.id === session.data.subjectId);
  const subjectName = subject
    ? tCatalog(`${subject.copyKey}.name` as `${typeof subject.copyKey}.name`)
    : t("subjectFallback");
  const subjectHref = subject ? studentSubjectDetailHref(subject.slug) : studentRoutes.subjects;
  const practiseAgainHref = subject
    ? studentPracticeSetupHref(subject.slug, session.data.practiceSetup?.topicId ?? undefined)
    : studentRoutes.subjects;

  return (
    <PracticeResultsView
      subjectName={subjectName}
      subjectHref={subjectHref}
      practiseAgainHref={practiseAgainHref}
      session={session.data}
      watermarkName={profile.fullName}
    />
  );
}
