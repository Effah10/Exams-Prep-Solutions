import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadPastPaperSession } from "@/lib/student/past-papers/queries";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { PastPaperSessionView } from "@/components/student/past-papers/past-paper-session-view";
import { TheoryPastPaperSessionView } from "@/components/student/past-papers/theory-past-paper-session-view";
import { isTheoryPastPaper } from "@/lib/student/past-papers/types";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export default async function PastPaperPage({params}:{params:Promise<{attemptId:string}>}) {
  const {profile}=await requireStudent();
  const {attemptId}=await params;
  const [result, subjectsResult, t] = await Promise.all([
    loadPastPaperSession(attemptId),
    listPublicSubjects().then((subjects) => ({ ok: true as const, subjects })).catch(() => ({ ok: false as const, subjects: [] as Awaited<ReturnType<typeof listPublicSubjects>> })),
    getTranslations("student.pastPapers"),
  ]);
  if(result.status==="not_found") notFound();
  if(result.status!=="ok") return <p role="alert">{t("errors.load")}</p>;
  if(result.data.status!=="in_progress") redirect(pastPaperResultsHref(attemptId));
  const subject = subjectsResult.subjects.find((item) => item.id === result.data.subjectId);
  const subjectHref=subject?studentSubjectDetailHref(subject.slug):studentRoutes.subjects;
  const subjectName=subject?.name??t("subjectFallback");
  if(isTheoryPastPaper(result.data)) return <TheoryPastPaperSessionView initialSession={result.data} subjectName={subjectName} subjectHref={subjectHref} watermarkName={profile.fullName}/>;
  return <PastPaperSessionView key={`${attemptId}:${result.data.section?.activeSection ?? "legacy"}`} initialSession={result.data} subjectName={subjectName} subjectHref={subjectHref} watermarkName={profile.fullName}/>;
}
