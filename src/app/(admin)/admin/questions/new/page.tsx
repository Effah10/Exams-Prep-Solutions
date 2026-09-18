import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { QuestionForm } from "@/components/forms/question-form";
import { Card } from "@/components/ui/card";
import { listSubjects, listTopics } from "@/lib/content/queries";
import type { QuestionType } from "@/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addQuestion") };
}

export default async function NewQuestionPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const params = await searchParams;
  const questionType: QuestionType = params.type === "theory" ? "theory" : "objective";
  const [subjects, topics] = await Promise.all([listSubjects(), listTopics()]);
  const t = await getTranslations("admin.questions");

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={questionType === "theory" ? t("newTheory") : t("newObjective")}
        description={t("newDescription")}
      />
      <Card>
        <QuestionForm questionType={questionType} subjects={subjects} topics={topics} />
      </Card>
    </div>
  );
}
