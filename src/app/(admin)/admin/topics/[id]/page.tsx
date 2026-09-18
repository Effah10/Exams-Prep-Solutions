import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { TopicForm } from "@/components/forms/topic-form";
import { Card } from "@/components/ui/card";
import { getTopic, listSubjects } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editTopic") };
}

export default async function EditTopicPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [topic, subjects] = await Promise.all([getTopic(id), listSubjects()]);
  const t = await getTranslations("admin.topics");

  if (!topic) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={t("editTitle", { name: topic.name })} description={topic.subjectName} />
      <Card className="max-w-xl">
        <TopicForm topic={topic} subjects={subjects} />
      </Card>
    </div>
  );
}
