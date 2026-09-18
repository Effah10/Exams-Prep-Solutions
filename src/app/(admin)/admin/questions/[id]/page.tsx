import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { QuestionForm } from "@/components/forms/question-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { setQuestionStatusAction } from "@/lib/content/actions";
import { getQuestion, listSubjects, listTopics } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editQuestion") };
}

export default async function EditQuestionPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [question, subjects, topics] = await Promise.all([getQuestion(id), listSubjects(), listTopics()]);
  const t = await getTranslations("admin.questions");

  if (!question) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={t("editTitle")}
        description={`${question.subjectName} · ${question.topicName}`}
        actions={<StatusBadge value={question.status} />}
      />
      <Card>
        <QuestionForm
          question={question}
          questionType={question.questionType}
          subjects={subjects}
          topics={topics}
        />
      </Card>
      <div className="flex flex-wrap gap-2">
        {question.status !== "archived" ? (
          <form action={setQuestionStatusAction}>
            <input type="hidden" name="id" value={question.id} />
            <input type="hidden" name="status" value="archived" />
            <Button type="submit" variant="danger">
              {t("archive")}
            </Button>
          </form>
        ) : (
          <form action={setQuestionStatusAction}>
            <input type="hidden" name="id" value={question.id} />
            <input type="hidden" name="status" value="draft" />
            <Button type="submit" variant="secondary">
              {t("restoreDraft")}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
