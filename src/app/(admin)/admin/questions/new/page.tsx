import type { Metadata } from "next";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { QuestionForm } from "@/components/forms/question-form";
import { Card } from "@/components/ui/card";
import { listSubjects, listTopics } from "@/lib/content/queries";
import type { QuestionType } from "@/types";

export const metadata: Metadata = {
  title: "Add question",
};

export default async function NewQuestionPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string }>;
}) {
  const params = await searchParams;
  const questionType: QuestionType = params.type === "theory" ? "theory" : "objective";
  const [subjects, topics] = await Promise.all([listSubjects(), listTopics()]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={questionType === "theory" ? "New theory question" : "New objective question"}
        description="Save a draft first, then publish when the wording and answers are ready."
      />
      <Card>
        <QuestionForm questionType={questionType} subjects={subjects} topics={topics} />
      </Card>
    </div>
  );
}
