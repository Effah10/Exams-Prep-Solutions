import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminQuestionRoutes } from "@/components/admin/content/content-routes";
import { QuestionBankOverviewView, QuestionBankView } from "@/components/admin/content/question-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { listManageSubjects } from "@/lib/content/manage-supabase";
import { isQuestionBankOverview, parseQuestionFilters } from "@/lib/content/question-rules";
import { listQuestionBank, listQuestionBankPaperTabs, listQuestionChoices } from "@/lib/content/question-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminQuestions") };
}

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; subject?: string; topic?: string; paper?: string; type?: string; status?: string; page?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const filters = parseQuestionFilters(await searchParams);
  const canEdit = hasAdminPermission(context.access, "content.edit");
  const canMark = hasAdminPermission(context.access, "assessments.mark");

  if (isQuestionBankOverview(filters)) {
    const subjects = await listManageSubjects();
    return (
      <QuestionBankOverviewView
        subjects={subjects.ok ? subjects.data : null}
        canEdit={canEdit}
        routes={adminQuestionRoutes}
      />
    );
  }

  const [page, choices, papers] = await Promise.all([
    listQuestionBank(filters),
    listQuestionChoices(),
    filters.subjectId ? listQuestionBankPaperTabs(filters.subjectId) : Promise.resolve({ ok: true as const, data: [] }),
  ]);

  return (
    <QuestionBankView
      page={page.ok ? page.data : null}
      choices={choices.ok ? choices.data : null}
      papers={papers.ok ? papers.data : null}
      filters={filters}
      canEdit={canEdit}
      canMark={canMark}
      routes={adminQuestionRoutes}
    />
  );
}
