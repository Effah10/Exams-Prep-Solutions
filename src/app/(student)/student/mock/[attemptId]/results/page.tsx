import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadMockSession } from "@/lib/student/mock/queries";
import { mockAttemptHref } from "@/lib/student/mock/links";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export default async function MockResultsPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { profile } = await requireStudent();
  const { attemptId } = await params;
  const [result, subjects, t] = await Promise.all([loadMockSession(attemptId), listPublicSubjects(), getTranslations("student.mock")]);
  if (result.status === "not_found") notFound();
  if (result.status !== "ok") return <p role="alert">{t("errorBody")}</p>;
  if (result.data.status === "in_progress") redirect(mockAttemptHref(attemptId));
  const subject = subjects.find((s) => s.id === result.data.subjectId);
  const subjectHref = subject ? studentSubjectDetailHref(subject.slug) : studentRoutes.subjects;
  return (
    <PracticeResultsView
      subjectName={subject?.name ?? t("session.subjectFallback")}
      subjectHref={subjectHref}
      practiseAgainHref={`${studentRoutes.mock}${subject ? `?subject=${encodeURIComponent(subject.slug)}` : ""}`}
      timingLabel={result.data.practiceSetup?.untimed ? t("timingOptions.untimed") : t("timingOptions.timed")}
      repeatLabel={t("tryAnother")}
      session={result.data}
      watermarkName={profile.fullName}
    />
  );
}
