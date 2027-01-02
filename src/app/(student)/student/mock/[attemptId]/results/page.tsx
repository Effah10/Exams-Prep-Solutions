import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadMockSession } from "@/lib/student/mock/queries";
import { mockAttemptHref } from "@/lib/student/mock/links";
import { isTheoryMockSession } from "@/lib/student/mock/parse";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { TheoryResultsView } from "@/components/student/past-papers/theory-results-view";
import { loadTheoryAutoState } from "@/lib/student/past-papers/auto-actions";
import { loadTheoryFeedback } from "@/lib/student/past-papers/queries";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export default async function MockResultsPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { profile } = await requireStudent();
  const { attemptId } = await params;
  const [result, subjects, t, tNav] = await Promise.all([
    loadMockSession(attemptId),
    listPublicSubjects(),
    getTranslations("student.mock"),
    getTranslations("student.nav"),
  ]);
  if (result.status === "not_found") notFound();
  if (result.status !== "ok") return <p role="alert">{t("errorBody")}</p>;
  if (result.data.status === "in_progress") redirect(mockAttemptHref(attemptId));
  const subject = subjects.find((s) => s.id === result.data.subjectId);
  const subjectName = subject?.name ?? t("session.subjectFallback");
  const subjectHref = subject ? studentSubjectDetailHref(subject.slug) : studentRoutes.subjects;

  if (isTheoryMockSession(result.data)) {
    const released = result.data.assessment?.status === "marked";
    const [autoMarking, feedback] = await Promise.all([released ? null : loadTheoryAutoState(attemptId), released ? loadTheoryFeedback(attemptId) : null]);
    return (
      <TheoryResultsView
        session={result.data}
        subjectName={subjectName}
        backHref={studentRoutes.mock}
        backLabel={t("backToSetup")}
        watermarkName={profile.fullName}
        autoMarking={autoMarking}
        feedback={feedback}
        titleOverride={t("session.title", { subject: subjectName })}
        breadcrumbItems={[
          { label: tNav("mock"), href: studentRoutes.mock },
          { label: t("crumbResults") },
        ]}
        persistCelebrate
        showSubmittedCelebration
      />
    );
  }

  return (
    <PracticeResultsView
      subjectName={subjectName}
      subjectHref={subjectHref}
      practiseAgainHref={`${studentRoutes.mock}${subject ? `?subject=${encodeURIComponent(subject.slug)}` : ""}`}
      timingLabel={
        result.data.practiceSetup?.untimed
          ? t("timingOptions.untimed")
          : t("timingOptions.timed")
      }
      repeatLabel={t("tryAnother")}
      session={result.data}
      watermarkName={profile.fullName}
      breadcrumbItems={[
        { label: tNav("mock"), href: studentRoutes.mock },
        { label: t("crumbResults") },
      ]}
      backHref={studentRoutes.mock}
      backLabel={t("backToSetup")}
      persistCelebrate
    />
  );
}
