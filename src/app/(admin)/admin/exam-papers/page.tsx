import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { ExamPaperListView } from "@/components/admin/content/exam-paper-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission, hasContentDraftWrite } from "@/lib/admin/permissions";
import { deleteExamPaperAction } from "@/lib/content/exam-paper-actions";
import { parseExamPaperFilters, parseExamPaperNotice } from "@/lib/content/exam-paper-rules";
import { listExamPapers } from "@/lib/content/exam-paper-supabase";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminExamPapers") };
}

export default async function AdminExamPapersPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    subject?: string;
    year?: string;
    session?: string;
    status?: string;
    type?: string;
    view?: string;
    page?: string;
    notice?: string;
  }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const query = await searchParams;
  const filters = parseExamPaperFilters(query);
  const [papers, subjects] = await Promise.all([listExamPapers(filters), listManageSubjects()]);
  return (
    <ExamPaperListView
      papers={papers.ok ? papers.data : null}
      subjects={subjects.ok ? subjects.data : null}
      filters={filters}
      total={papers.ok ? papers.total : 0}
      page={papers.ok ? papers.page : 1}
      totalPages={papers.ok ? papers.totalPages : 1}
      groupTotal={papers.ok ? papers.groupTotal : 0}
      groups={papers.ok ? papers.groups : []}
      yearOptions={papers.ok ? papers.yearOptions : []}
      canEdit={hasContentDraftWrite(context.access)}
      canChangeStatus={hasAdminPermission(context.access, "content.edit")}
      canPermanentlyDelete={hasAdminPermission(context.access, "content.delete")}
      notice={parseExamPaperNotice(query.notice) ?? undefined}
      deleteAction={deleteExamPaperAction}
    />
  );
}
