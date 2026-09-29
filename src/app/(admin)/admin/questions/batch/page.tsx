import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminQuestionRoutes } from "@/components/admin/content/content-routes";
import { QuestionBatchView } from "@/components/admin/content/question-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { saveQuestionEntryAction } from "@/lib/content/question-actions";
import { sanitizeReturnQuery } from "@/lib/content/question-rules";
import { listQuestionChoices } from "@/lib/content/question-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("addQuestions") };
}

export default async function QuestionBatchPage({
  searchParams,
}: {
  searchParams: Promise<{ type?: string; subject?: string; topic?: string; from?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const [query, choices] = await Promise.all([searchParams, listQuestionChoices()]);

  return (
    <QuestionBatchView
      type={query.type === "theory" ? "theory" : "objective"}
      subjectId={query.subject}
      topicId={query.topic}
      choices={choices.ok ? choices.data : null}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      from={sanitizeReturnQuery(query.from)}
      routes={adminQuestionRoutes}
      entryAction={saveQuestionEntryAction}
    />
  );
}
