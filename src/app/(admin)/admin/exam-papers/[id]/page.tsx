import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ExamPaperDetailView } from "@/components/admin/content/exam-paper-views";
import { ExamPaperStudentPreview } from "@/components/admin/content/exam-paper-student-preview";
import { Banner, PageHead } from "@/components/admin/content/content-parts";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission, hasContentDraftWrite } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { parseExamPaperMemberFilter, parseExamPaperNotice, sanitizeExamPaperReturnQuery } from "@/lib/content/exam-paper-rules";
import {
  addExamPaperQuestionsAction,
  deleteExamPaperAction,
  moveExamPaperQuestionAction,
  removeExamPaperQuestionAction,
  saveExamPaperAction,
  saveExamPaperQuestionAction,
  setExamPaperMarksAction,
  setExamPaperStatusAction,
} from "@/lib/content/exam-paper-actions";
import { getExamPaper, listExamPaperQuestionCandidates } from "@/lib/content/exam-paper-supabase";
import { listPaperDocuments, loadReconciliation } from "@/lib/import/reconcile-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { listManageSubjects } from "@/lib/content/manage-supabase";
import dash from "@/components/admin/admin-dashboard.module.css";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editExamPaper") };
}

export default async function ExamPaperDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string; from?: string; questionQ?: string; tab?: string; edit?: string; add?: string; show?: string; memberFilter?: string; review?: string; section?: string; page?: string; recover?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const from = sanitizeExamPaperReturnQuery(query.from);
  const listHref = `${adminRoutes.examPapers}${from ? `?${from}` : ""}`;
  const questionQuery = (query.questionQ ?? "").replace(/\s+/g, " ").trim().slice(0, 100);
  const result = await getExamPaper(id);
  if (!result.ok) {
    const t = await getTranslations("admin.examPapers");
    return <div className={dash.dashboard}><PageHead title={t("title")} back={{ href: adminRoutes.examPapers, label: t("back") }} /><Banner tone="error">{t("loadError")}</Banner></div>;
  }
  if (!result.data) notFound();
  if (query.tab === "preview" && hasAdminPermission(context.access, "content.view")) {
    return <ExamPaperStudentPreview paper={result.data} section={query.section} page={query.page} />;
  }
  const [subjects, reconciliation, candidates] = await Promise.all([
    listManageSubjects(),
    loadReconciliation(await createSupabaseServerClient(), id, result.data.publication.importBlockers ?? []),
    listExamPaperQuestionCandidates({ subjectId: result.data.subjectId, paperType: result.data.paperType, q: questionQuery }),
  ]);
  if (!subjects.ok || !candidates.ok) {
    const t = await getTranslations("admin.examPapers");
    return <div className={dash.dashboard}><PageHead title={t("title")} back={{ href: adminRoutes.examPapers, label: t("back") }} /><Banner tone="error">{t("loadError")}</Banner></div>;
  }
  return (
    <ExamPaperDetailView
      paper={result.data}
      subjects={subjects.data}
      candidates={candidates.data}
      notice={parseExamPaperNotice(query.notice) ?? undefined}
      listHref={listHref}
      returnQuery={from}
      questionQuery={questionQuery}
      canEdit={hasContentDraftWrite(context.access)}
      canDeletePaper={hasAdminPermission(context.access, "content.delete")}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      saveAction={saveExamPaperAction}
      statusAction={setExamPaperStatusAction}
      addQuestionsAction={addExamPaperQuestionsAction}
      saveMemberAction={saveExamPaperQuestionAction}
      moveMemberAction={moveExamPaperQuestionAction}
      removeMemberAction={removeExamPaperQuestionAction}
      marksAction={setExamPaperMarksAction}
      deleteAction={deleteExamPaperAction}
      pageHref={`${adminRoutes.examPapers}/${id}${from ? `?from=${encodeURIComponent(from)}` : ""}`}
      tab={query.tab === "details" ? "details" : "questions"}
      editing={query.edit === "1"}
      adding={query.add === "1"}
      memberFilter={parseExamPaperMemberFilter(query.memberFilter, query.show === "problems")}
      recovering={query.recover === "1"}
      documents={query.recover === "1" ? await listPaperDocuments(await createSupabaseServerClient(), id) : []}
      reconciliation={reconciliation}
      reviewQuestionId={query.review && /^[0-9a-f-]{36}$/i.test(query.review) ? query.review : null}
    />
  );
}
