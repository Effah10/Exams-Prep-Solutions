import type { Metadata } from "next";
import Link from "next/link";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { setTopicActiveAction } from "@/lib/content/actions";
import { listSubjects, listTopics } from "@/lib/content/queries";
import { adminRoutes } from "@/lib/constants/routes";

export const metadata: Metadata = {
  title: "Topics",
};

export default async function AdminTopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string }>;
}) {
  const params = await searchParams;
  const [subjects, topics] = await Promise.all([listSubjects(), listTopics(params.subject || undefined)]);

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Topics"
        description="Group questions under a subject. Filter by subject to work faster."
        actions={<Button href={`${adminRoutes.topics}/new`}>Add topic</Button>}
      />
      <form method="get" className="flex max-w-md flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Select name="subject" defaultValue={params.subject ?? ""}>
            <option value="">All subjects</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary">
          Filter
        </Button>
      </form>
      {topics.length === 0 ? (
        <EmptyState title="No topics yet" description="Add a topic so questions can be organised.">
          <Button href={`${adminRoutes.topics}/new`}>Add topic</Button>
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0">
          <ul>
            {topics.map((topic) => (
              <li key={topic.id} className="border-b border-border px-4 py-4 last:border-b-0">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <Link href={`${adminRoutes.topics}/${topic.id}`} className="font-medium hover:text-sea-blue">
                      {topic.name}
                    </Link>
                    <p className="mt-1 text-sm text-muted">
                      {topic.subjectName}
                      {topic.syllabusReference ? ` · ${topic.syllabusReference}` : ""}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusBadge value={topic.isActive ? "active" : "inactive"} />
                    <Button href={`${adminRoutes.topics}/${topic.id}`} variant="secondary">
                      Edit
                    </Button>
                    <form action={setTopicActiveAction}>
                      <input type="hidden" name="id" value={topic.id} />
                      <input type="hidden" name="isActive" value={topic.isActive ? "false" : "true"} />
                      <Button type="submit" variant="ghost">
                        {topic.isActive ? "Deactivate" : "Activate"}
                      </Button>
                    </form>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}
