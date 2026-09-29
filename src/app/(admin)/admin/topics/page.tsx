import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminContentRoutes } from "@/components/admin/content/content-routes";
import { TopicsListView } from "@/components/admin/content/topic-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { setTopicStatusAction } from "@/lib/content/manage-actions";
import { parseManageNotice } from "@/lib/content/manage-rules";
import { listManageSubjects, listManageTopics } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTopics") };
}

export default async function AdminTopicsPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string; notice?: string; topic?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const [params, subjectsResult] = await Promise.all([searchParams, listManageSubjects()]);
  const subjects = subjectsResult.ok ? subjectsResult.data : null;
  const selected = subjects?.find((subject) => subject.id === params.subject) ?? subjects?.[0] ?? null;
  const topicsResult = selected ? await listManageTopics(selected.id) : null;

  return (
    <TopicsListView
      subjects={subjects}
      selected={selected}
      topics={topicsResult?.ok ? topicsResult.data : null}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      notice={parseManageNotice(params.notice)}
      highlightId={params.topic}
      routes={adminContentRoutes}
      statusAction={setTopicStatusAction}
    />
  );
}
