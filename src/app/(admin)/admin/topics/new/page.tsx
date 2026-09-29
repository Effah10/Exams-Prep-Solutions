import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminContentRoutes } from "@/components/admin/content/content-routes";
import { TopicNewView } from "@/components/admin/content/topic-views";
import { createTopicAction } from "@/lib/content/manage-actions";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addTopic") };
}

export default async function NewTopicPage({ searchParams }: { searchParams: Promise<{ subject?: string }> }) {
  const [params, result] = await Promise.all([searchParams, listManageSubjects()]);

  return (
    <TopicNewView
      subjects={result.ok ? result.data : null}
      defaultSubjectId={params.subject}
      routes={adminContentRoutes}
      createAction={createTopicAction}
    />
  );
}
