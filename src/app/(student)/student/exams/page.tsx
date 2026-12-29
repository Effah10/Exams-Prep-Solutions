import type {Metadata} from "next";
import {getTranslations} from "next-intl/server";
import {StudentExamsView} from "@/components/student/past-papers/student-exams-view";
import {buildExamCataloguePage, parseExamCatalogueQuery} from "@/lib/student/past-papers/exam-catalogue-page";
import {loadExamsCatalogue} from "@/lib/student/past-papers/queries";
import {loadRankingParticipation} from "@/lib/student/rankings/queries";
import {requireStudent} from "@/lib/auth/require-student";
export async function generateMetadata():Promise<Metadata>{const t=await getTranslations("student.exams");return{title:t("title")};}
export default async function StudentExamsPage({searchParams}:{searchParams:Promise<Record<string,string|string[]|undefined>>}){
  await requireStudent();
  const [raw,result,ranking]=await Promise.all([searchParams,loadExamsCatalogue(),loadRankingParticipation()]);
  const query=parseExamCatalogueQuery(raw);
  const catalogue=result.status==="ok"
    ?{status:"ok" as const,entitled:result.entitled,...buildExamCataloguePage(result.papers,result.fullExamPairs,query,undefined,result.examGroups)}
    :{status:result.status};
  return <StudentExamsView catalogue={catalogue} query={query} ranking={ranking}/>;
}
