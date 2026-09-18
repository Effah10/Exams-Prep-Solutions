import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { TopicForm } from "@/components/forms/topic-form";
import { Card } from "@/components/ui/card";
import { listSubjects } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addTopic") };
}

export default async function NewTopicPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string }>;
}) {
  const params = await searchParams;
  const subjects = await listSubjects();
  const t = await getTranslations("admin.topics");

  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("newTitle")} description={t("newDescription")} />
      <Card className="max-w-xl">
        <TopicForm subjects={subjects} defaultSubjectId={params.subject} />
      </Card>
    </div>
  );
}
