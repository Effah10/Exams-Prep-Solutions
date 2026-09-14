import type { Metadata } from "next";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { TopicForm } from "@/components/forms/topic-form";
import { Card } from "@/components/ui/card";
import { listSubjects } from "@/lib/content/queries";

export const metadata: Metadata = {
  title: "Add topic",
};

export default async function NewTopicPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string }>;
}) {
  const params = await searchParams;
  const subjects = await listSubjects();

  return (
    <div className="space-y-6">
      <AdminPageHeader title="Add topic" description="Topics belong to one subject." />
      <Card className="max-w-xl">
        <TopicForm subjects={subjects} defaultSubjectId={params.subject} />
      </Card>
    </div>
  );
}
