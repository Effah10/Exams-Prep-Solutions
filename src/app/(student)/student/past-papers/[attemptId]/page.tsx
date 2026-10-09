import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { requireStudent } from "@/lib/auth/require-student";
import { listPublicSubjects } from "@/lib/content/queries";
import { loadPastPaperSession } from "@/lib/student/past-papers/queries";
import { pastPaperResultsHref } from "@/lib/student/past-papers/links";
import { PastPaperSessionView } from "@/components/student/past-papers/past-paper-session-view";
import { studentRoutes } from "@/lib/constants/routes";
import { studentSubjectDetailHref } from "@/lib/student/subjects-links";

export default async function PastPaperPage({params}:{params:Promise<{attemptId:string}>}) {
  await requireStudent();
  const {attemptId}=await params;
  const [result,subjects,t]=await Promise.all([loadPastPaperSession(attemptId),listPublicSubjects(),getTranslations("student.pastPapers")]);
  if(result.status==="not_found") notFound();
  if(result.status!=="ok") return <p role="alert">{t("errors.load")}</p>;
  if(result.data.status!=="in_progress") redirect(pastPaperResultsHref(attemptId));
  const subject=subjects.find(item=>item.id===result.data.subjectId);
  return <PastPaperSessionView initialSession={result.data} subjectName={subject?.name??t("subjectFallback")} subjectHref={subject?studentSubjectDetailHref(subject.slug):studentRoutes.subjects}/>;
}
