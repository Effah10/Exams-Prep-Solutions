import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadMockSession } from "@/lib/student/mock/queries";
import { mockResultsHref } from "@/lib/student/mock/links";
import { MockSessionView } from "@/components/student/mock/mock-session-view";

export default async function MockAttemptPage({ params }: { params: Promise<{ attemptId: string }> }) {
  const { profile } = await requireStudent(); const { attemptId } = await params;
  const [result, subjects, t] = await Promise.all([loadMockSession(attemptId), listPublicSubjects(), getTranslations("student.mock.session")]);
  if (result.status === "not_found") notFound();
  if (result.status !== "ok") return <p role="alert">{t("loadError")}</p>;
  if (result.data.status !== "in_progress") redirect(mockResultsHref(attemptId));
  return <MockSessionView initialSession={result.data} subjectName={subjects.find((s) => s.id === result.data.subjectId)?.name ?? t("subjectFallback")} watermarkName={profile.fullName} />;
}
