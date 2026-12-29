import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadTheoryAutoState } from "@/lib/student/past-papers/auto-actions";
import { loadPastPaperSession } from "@/lib/student/past-papers/queries";
import { loadExamSittingStatus } from "@/lib/student/past-papers/actions";
import { StartPaperButton } from "@/components/student/past-papers/start-paper-button";
import { pastPaperAttemptHref } from "@/lib/student/past-papers/links";
import { MixedPastPaperResultsView } from "@/components/student/past-papers/mixed-past-paper-results-view";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { TheoryAutoStatus } from "@/components/student/past-papers/theory-auto-status";
import { TheoryResultsView } from "@/components/student/past-papers/theory-results-view";
import { isMixedPastPaperSession, isTheoryPastPaper, skippedSectionB } from "@/lib/student/past-papers/types";
import { questionLayout, questionTextForLayout } from "@/lib/student/attempt-layout";
import type { PracticeQuestionSnapshot } from "@/lib/student/practice/types";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

const componentKeys = ["p1_part_a", "p1_part_b", "p1_complete", "p2_complete", "objective", "theory", "practical"] as const;

export default async function PastPaperResultsPage({params}:{params:Promise<{attemptId:string}>}) {
  const { profile } = await requireStudent();
  const {attemptId}=await params;
  const [result,subjects,t,sitting]=await Promise.all([loadPastPaperSession(attemptId),listPublicSubjects(),getTranslations("student.pastPapers"),loadExamSittingStatus(attemptId)]);
  const exams = await getTranslations("student.exams");
  const nextComponent = componentKeys.find((key) => key === sitting?.nextComponentKey);
  if(result.status==="not_found") notFound();
  if(result.status!=="ok") return <p role="alert">{t("errors.resultsLoad")}</p>;
  if(result.data.status==="in_progress") redirect(pastPaperAttemptHref(attemptId));
  const subject=subjects.find(item=>item.id===result.data.subjectId);
  const subjectHref=subject?studentSubjectDetailHref(subject.slug):studentRoutes.subjects;
  const continueControl = sitting?.nextDurationMinutes ? (
    <StartPaperButton
      paperId={sitting.nextPaperId}
      label={nextComponent
        ? exams("continueNamedComponent", { component: exams(`componentKeys.${nextComponent}`) })
        : exams("continueNextComponent")}
      duration={sitting.nextDurationMinutes}
      instructions={sitting.nextInstructions}
      previewHeading={[subject?.name, sitting.nextPaper?.year, nextComponent ? exams(`componentKeys.${nextComponent}`) : sitting.nextPaper?.title].filter(Boolean).join(" · ") || null}
      questionCount={sitting.nextPaper?.questionCount}
      answerCount={sitting.nextPaper?.answerCount}
      selectionSections={sitting.nextPaper?.selectionSections}
      paperType={sitting.nextPaperType}
      continueAttemptId={attemptId}
      rankingExcluded={sitting.mode === "full" ? null : "component"}
      testId="exam-continue-component"
    />
  ) : null;
  if(isTheoryPastPaper(result.data)) {
    const autoMarking = await loadTheoryAutoState(attemptId);
    return (
      <>
      {continueControl}
      <TheoryResultsView
        session={result.data}
        subjectName={subject?.name??t("subjectFallback")}
        backHref={subjectHref}
        watermarkName={profile.fullName}
        autoMarking={autoMarking}
      />
      </>
    );
  }
  if (skippedSectionB(result.data) || isMixedPastPaperSession(result.data) || (result.data.theoryReview?.length ?? 0) > 0) {
    const autoMarking = skippedSectionB(result.data) ? null : await loadTheoryAutoState(attemptId);
    return (
      <>
      {continueControl}
      {autoMarking && autoMarking.phase !== "complete" ? (
        <TheoryAutoStatus attemptId={attemptId} initial={autoMarking} />
      ) : null}
      <MixedPastPaperResultsView
        session={result.data}
        subjectName={subject?.name ?? t("subjectFallback")}
        subjectHref={subjectHref}
        watermarkName={profile.fullName}
      />
      </>
    );
  }
  const layout = result.data.layout;
  // Results show no separate passage, so only the repeated structure headings are hidden.
  const withoutHeadings = <T extends { attemptQuestionId: string; question: PracticeQuestionSnapshot }>(item: T): T => ({
    ...item,
    question: {
      ...item.question,
      questionText: questionTextForLayout(item.question.questionText, {
        ...questionLayout(layout, item.attemptQuestionId, item.question.sourceNumber ?? null),
        passage: null,
      }),
    },
  });
  const session = layout
    ? { ...result.data, questions: result.data.questions.map(withoutHeadings), review: result.data.review?.map(withoutHeadings) }
    : result.data;
  return (
    <>
    {continueControl}
    <PracticeResultsView
      subjectName={subject?.name??t("subjectFallback")}
      subjectHref={subjectHref}
      practiseAgainHref={subjectHref}
      timingLabel={t("badge")}
      repeatLabel={t("backToPapers")}
      session={session}
      watermarkName={profile.fullName}
    />
    </>
  );
}
