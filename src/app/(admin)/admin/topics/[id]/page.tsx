import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { TopicForm } from "@/components/forms/topic-form";
import { Card } from "@/components/ui/card";
import { getTopic, listSubjects } from "@/lib/content/queries";

export const metadata: Metadata = {
  title: "Edit topic",
};

export default async function EditTopicPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const [topic, subjects] = await Promise.all([getTopic(id), listSubjects()]);

  if (!topic) {
    notFound();
  }

  return (
    <div className="space-y-6">
      <AdminPageHeader title={`Edit ${topic.name}`} description={topic.subjectName} />
      <Card className="max-w-xl">
        <TopicForm topic={topic} subjects={subjects} />
      </Card>
    </div>
  );
}
