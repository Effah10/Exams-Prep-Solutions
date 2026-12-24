import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import common from "@/components/admin/content/admin-content.module.css";
import { adminQuestionRoutes } from "@/components/admin/content/content-routes";
import { QuestionBankView } from "@/components/admin/content/question-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission, hasContentDraftWrite } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { parseQuestionFilters } from "@/lib/content/question-rules";
import {
  listQuestionBank,
  listQuestionBankPaperTabs,
  listQuestionBankSummary,
  listQuestionChoices,
} from "@/lib/content/question-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminQuestions") };
}

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    subject?: string;
    topic?: string;
    paper?: string;
    year?: string;
    type?: string;
    status?: string;
    page?: string;
  }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const filters = parseQuestionFilters(await searchParams);
  const canEdit = hasContentDraftWrite(context.access);
  const canMark = hasAdminPermission(context.access, "assessments.mark");
  const tAudit = await getTranslations("admin.theoryAudit");

  const [page, choices, papers, summary] = await Promise.all([
    listQuestionBank(filters),
    listQuestionChoices(),
    filters.subjectId ? listQuestionBankPaperTabs(filters.subjectId) : Promise.resolve({ ok: true as const, data: [] }),
    listQuestionBankSummary(),
  ]);

  return (
    <>
      {hasAdminPermission(context.access, "content.edit") ? (
        <p className={common.hint}>
          <Link href={`${adminRoutes.questions}/theory-audit`} data-testid="theory-audit-entry">
            {tAudit("entry")}
          </Link>
        </p>
      ) : null}
      <QuestionBankView
        page={page.ok ? page.data : null}
        choices={choices.ok ? choices.data : null}
        papers={papers.ok ? papers.data : null}
        summary={summary.ok ? summary.data : null}
        filters={filters}
        canEdit={canEdit}
        canMark={canMark}
        routes={adminQuestionRoutes}
      />
    </>
  );
}
