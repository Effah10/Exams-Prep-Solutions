import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadTheoryAutoState } from "@/lib/student/past-papers/auto-actions";
import { loadPastPaperSession } from "@/lib/student/past-papers/queries";
import { pastPaperAttemptHref } from "@/lib/student/past-papers/links";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { TheoryResultsView } from "@/components/student/past-papers/theory-results-view";
import { isTheoryPastPaper } from "@/lib/student/past-papers/types";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export default async function PastPaperResultsPage({params}:{params:Promise<{attemptId:string}>}) {
  const { profile } = await requireStudent();
  const {attemptId}=await params;
  const [result,subjects,t]=await Promise.all([loadPastPaperSession(attemptId),listPublicSubjects(),getTranslations("student.pastPapers")]);
  if(result.status==="not_found") notFound();
  if(result.status!=="ok") return <p role="alert">{t("errors.resultsLoad")}</p>;
  if(result.data.status==="in_progress") redirect(pastPaperAttemptHref(attemptId));
  const subject=subjects.find(item=>item.id===result.data.subjectId);
  const subjectHref=subject?studentSubjectDetailHref(subject.slug):studentRoutes.subjects;
  if(isTheoryPastPaper(result.data)) {
    const autoMarking = await loadTheoryAutoState(attemptId);
    return (
      <TheoryResultsView
        session={result.data}
        subjectName={subject?.name??t("subjectFallback")}
        backHref={subjectHref}
        watermarkName={profile.fullName}
        autoMarking={autoMarking}
      />
    );
  }
  return (
    <PracticeResultsView
      subjectName={subject?.name??t("subjectFallback")}
      subjectHref={subjectHref}
      practiseAgainHref={subjectHref}
      timingLabel={t("badge")}
      repeatLabel={t("backToPapers")}
      session={result.data}
      watermarkName={profile.fullName}
    />
  );
}
