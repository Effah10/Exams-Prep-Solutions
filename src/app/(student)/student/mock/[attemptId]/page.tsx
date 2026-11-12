import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadMockSession } from "@/lib/student/mock/queries";
import { mockResultsHref } from "@/lib/student/mock/links";
import { isTheoryMockSession } from "@/lib/student/mock/parse";
import { MockSessionView } from "@/components/student/mock/mock-session-view";
import { TheoryPastPaperSessionView } from "@/components/student/past-papers/theory-past-paper-session-view";
import { studentRoutes } from "@/lib/constants/routes";
import { submitMockAction } from "@/lib/student/mock/actions";

export default async function MockAttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { profile } = await requireStudent();
  const { attemptId } = await params;
  const [result, subjects, t] = await Promise.all([
    loadMockSession(attemptId),
    listPublicSubjects(),
    getTranslations("student.mock.session"),
  ]);
  if (result.status === "not_found") notFound();
  if (result.status !== "ok") return <p role="alert">{t("loadError")}</p>;
  if (result.data.status !== "in_progress") redirect(mockResultsHref(attemptId));
  const subjectName = subjects.find((s) => s.id === result.data.subjectId)?.name ?? t("subjectFallback");

  if (isTheoryMockSession(result.data)) {
    return (
      <TheoryPastPaperSessionView
        initialSession={result.data}
        subjectName={subjectName}
        subjectHref={studentRoutes.mock}
        watermarkName={profile.fullName}
        titleOverride={t("title", { subject: subjectName })}
        backLabel={t("back")}
        leaveHref={studentRoutes.mock}
        leaveLabel={t("leave")}
        leaveTimerHelp={result.data.expiresAt ? t("leaveTimerHelp") : undefined}
        resultsHref={mockResultsHref(attemptId)}
        submitAttempt={submitMockAction}
      />
    );
  }

  return (
    <MockSessionView
      initialSession={result.data}
      subjectName={subjectName}
      watermarkName={profile.fullName}
    />
  );
}
