import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminQuestionRoutes } from "@/components/admin/content/content-routes";
import { QuestionBankView } from "@/components/admin/content/question-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { parseQuestionFilters } from "@/lib/content/question-rules";
import { listQuestionBank, listQuestionChoices } from "@/lib/content/question-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminQuestions") };
}

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; subject?: string; topic?: string; type?: string; status?: string; page?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const filters = parseQuestionFilters(await searchParams);
  const [page, choices] = await Promise.all([listQuestionBank(filters), listQuestionChoices()]);

  return (
    <QuestionBankView
      page={page.ok ? page.data : null}
      choices={choices.ok ? choices.data : null}
      filters={filters}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      routes={adminQuestionRoutes}
    />
  );
}
