import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/select";
import { setTopicActiveAction } from "@/lib/content/actions";
import { listSubjects, listTopics } from "@/lib/content/queries";
import { adminRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTopics") };
}

export default async function AdminTopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string }>;
}) {
  const params = await searchParams;
  const [subjects, topics] = await Promise.all([listSubjects(), listTopics(params.subject || undefined)]);
  const t = await getTranslations("admin.topics");

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={t("title")}
        description={t("description")}
        actions={<Button href={`${adminRoutes.topics}/new`}>{t("add")}</Button>}
      />
      <form method="get" className="flex max-w-md flex-wrap items-end gap-2">
        <div className="min-w-56 flex-1">
          <Select name="subject" defaultValue={params.subject ?? ""}>
            <option value="">{t("allSubjects")}</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary">
          {t("filter")}
        </Button>
      </form>
      {topics.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyBody")}>
          <Button href={`${adminRoutes.topics}/new`}>{t("add")}</Button>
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
                      {t("edit")}
                    </Button>
                    <form action={setTopicActiveAction}>
                      <input type="hidden" name="id" value={topic.id} />
                      <input type="hidden" name="isActive" value={topic.isActive ? "false" : "true"} />
                      <Button type="submit" variant="ghost">
                        {topic.isActive ? t("deactivate") : t("activate")}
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
