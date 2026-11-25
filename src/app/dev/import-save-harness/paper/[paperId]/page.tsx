import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ADMIN_FIXTURE_NAMES, adminFixtureAccess, allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { fixtureDeletePaper } from "@/app/dev/admin-exam-papers/actions";
import { AdminShell } from "@/components/admin/admin-shell";
import { ExamPaperDetailView } from "@/components/admin/content/exam-paper-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import {
  addExamPaperQuestionsAction,
  moveExamPaperQuestionAction,
  removeExamPaperQuestionAction,
  saveExamPaperAction,
  saveExamPaperQuestionAction,
  setExamPaperMarksAction,
  setExamPaperStatusAction,
} from "@/lib/content/exam-paper-actions";
import { parseExamPaperMemberFilter } from "@/lib/content/exam-paper-rules";
import { isImportHarnessActive, loadHarnessDb } from "@/lib/import/harness-loader";

export const dynamic = "force-dynamic";

export default async function ImportHarnessPaperPage({
  params,
  searchParams,
}: {
  params: Promise<{ paperId: string }>;
  searchParams: Promise<{ tab?: string; theme?: string; edit?: string; show?: string; memberFilter?: string }>;
}) {
  if (process.env.NODE_ENV === "production" || !allowDevFixtures() || !isImportHarnessActive()) notFound();
  const { loadHarnessExamPaper, loadHarnessSubjects } = await loadHarnessDb();
  const [{ paperId }, query] = await Promise.all([params, searchParams]);
  const [paper, subjects] = await Promise.all([loadHarnessExamPaper(paperId), loadHarnessSubjects()]);
  if (!paper) notFound();
  const persona = "super" as const;
  const access = adminFixtureAccess(persona);
  const t = await getTranslations("admin.levels");
  const pageHref = `/dev/import-save-harness/paper/${paperId}`;

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={query.theme === "dark" ? "dark" : "light"}
      navGroups={adminNavGroups(access)}
    >
      <ExamPaperDetailView
        paper={paper}
        subjects={subjects}
        candidates={[]}
        canEdit
        canPublish
        saveAction={saveExamPaperAction}
        statusAction={setExamPaperStatusAction}
        addQuestionsAction={addExamPaperQuestionsAction}
        saveMemberAction={saveExamPaperQuestionAction}
        moveMemberAction={moveExamPaperQuestionAction}
        removeMemberAction={removeExamPaperQuestionAction}
        marksAction={setExamPaperMarksAction}
        deleteAction={fixtureDeletePaper}
        listHref="/dev/import-save-harness"
        pageHref={pageHref}
        tab={query.tab === "details" ? "details" : "questions"}
        editing={query.edit === "1"}
        memberFilter={parseExamPaperMemberFilter(query.memberFilter, query.show === "problems")}
      />
    </AdminShell>
  );
}
