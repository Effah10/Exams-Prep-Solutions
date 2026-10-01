import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ExamPaperNewView } from "@/components/admin/content/exam-paper-views";
import { saveExamPaperAction } from "@/lib/content/exam-paper-actions";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("newExamPaper") };
}

export default async function NewExamPaperPage() {
  const subjects = await listManageSubjects();
  return <ExamPaperNewView subjects={subjects.ok ? subjects.data : null} saveAction={saveExamPaperAction} />;
}
