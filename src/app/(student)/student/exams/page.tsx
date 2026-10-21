import type {Metadata} from "next";
import {getTranslations} from "next-intl/server";
import {StudentExamsView} from "@/components/student/past-papers/student-exams-view";
import {loadExamsCatalogue} from "@/lib/student/past-papers/queries";
import {loadRankingParticipation} from "@/lib/student/rankings/queries";
export async function generateMetadata():Promise<Metadata>{const t=await getTranslations("student.exams");return{title:t("title")};}
export default async function StudentExamsPage(){
  const [result,ranking]=await Promise.all([loadExamsCatalogue(),loadRankingParticipation()]);
  return <StudentExamsView result={result} ranking={ranking}/>;
}
