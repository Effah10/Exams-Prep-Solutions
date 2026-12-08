import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { ImportListView, type ImportWorkspaceListEntry } from "@/components/admin/import/import-views";
import { ImportWorkspaceFilters } from "@/components/admin/import/import-workspace-filters";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission, hasContentDraftWrite } from "@/lib/admin/permissions";
import { getExamPaper } from "@/lib/content/exam-paper-supabase";
import { listQuestionChoices } from "@/lib/content/question-supabase";
import { listImportBatches } from "@/lib/import/import-batch-supabase";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminImport") };
}

export default async function AdminImportListPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const query = await searchParams;
  const value = (key: string) => typeof query[key] === "string" ? query[key] as string : "";
  const uuid = (key: string) => /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value(key)) ? value(key) : null;
  const paperId = uuid("paper");
  const historyPaperId = uuid("historyPaper");
  const subjectId = uuid("subject");
  const archivedOnly = value("archived") === "1";
  const year = /^\d{4}$/.test(value("year")) ? Number(value("year")) : null;
  const status = ["completed", "in_review"].includes(value("status")) ? value("status") : null;
  const search = value("q").trim().slice(0, 160);
  const page = /^\d{1,5}$/.test(value("page")) ? Math.max(1, Number(value("page"))) : 1;
  const size = [10, 20].includes(Number(value("size"))) ? Number(value("size")) : 5;
  const supabase = await createSupabaseServerClient();
  const [index, choices, targetPaper, t] = await Promise.all([
    supabase.rpc("admin_import_workspace_page", {
      p_archived: archivedOnly, p_search: search, p_subject: subjectId, p_year: year,
      p_status: status, p_paper: historyPaperId, p_page: page, p_size: size,
    }),
    listQuestionChoices(),
    paperId ? getExamPaper(paperId) : Promise.resolve({ ok: true as const, data: null }),
    getTranslations("admin.import"),
  ]);
  if (index.error) console.error("[import-history]", index.error.code, index.error.message);
  const workspacePage = !index.error && Array.isArray(index.data?.workspaces) && Number.isInteger(index.data?.total) ? index.data as {
    total: number;
    workspaces: ImportWorkspaceListEntry[];
  } : null;
  const batches = workspacePage
    ? await listImportBatches(supabase, { archivedOnly, ids: workspacePage.workspaces.flatMap((group) => group.batchIds) })
    : null;
  const subjects = choices.ok ? choices.data.subjects.map((subject) => ({ id: subject.id, name: subject.name })) : [];
  const paper = targetPaper.ok ? targetPaper.data : null;
  const path = "/admin/questions/import";
  const filters = new URLSearchParams();
  for (const [key, field] of Object.entries({ q: search, year, subject: subjectId, status, paper: paperId, historyPaper: historyPaperId, size: size === 5 ? null : size })) {
    if (field) filters.set(key, String(field));
  }
  if (archivedOnly) filters.set("archived", "1");
  const pageHref = (next: number) => {
    const params = new URLSearchParams(filters);
    params.set("page", String(next));
    return `${path}?${params}`;
  };
  return (
    <ImportListView
      batches={batches}
      workspaces={workspacePage?.workspaces}
      selectionKey={pageHref(page)}
      importHref={path}
      listControls={
        <>
          <ImportWorkspaceFilters path={path} destination={paperId} label={t("workspaceFilters")} clearLabel={t("workspaceClear")} loadingLabel={t("workspaceLoading")}>
            <label>{t("workspaceSearch")} <input name="q" defaultValue={search} maxLength={160} /></label>
            <label>{t("workspaceSubject")} <select name="subject" defaultValue={subjectId ?? ""}>
              <option value="">{t("workspaceAll")}</option>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </select></label>
            <label>{t("workspaceYear")} <select name="year" defaultValue={year ?? ""}>
              <option value="">{t("workspaceAll")}</option>
              {Array.from({ length: new Date().getUTCFullYear() - 1899 }, (_, i) => new Date().getUTCFullYear() - i)
                .map((entry) => <option key={entry}>{entry}</option>)}
            </select></label>
            <label>{t("workspaceStatus")} <select name="status" defaultValue={status ?? ""}>
              <option value="">{t("workspaceAll")}</option>
              <option value="in_review">{t("listBadges.in_review")}</option>
              <option value="completed">{t("listBadges.drafts_saved")}</option>
            </select></label>
            <label>{t("archivedFilter")} <select name="archived" defaultValue={archivedOnly ? "1" : ""}>
              <option value="">{t("showActiveImports")}</option>
              <option value="1">{t("showArchivedImports")}</option>
            </select></label>
            <label>{t("workspaceDisplay")} <select name="size" defaultValue={size === 5 ? "" : size}>
              <option value="">5</option><option>10</option><option>20</option>
            </select></label>
            {paperId || historyPaperId ? (
              <label className="self-center"><span>{t("workspacePaperOnly")}</span>
                <select name="historyPaper" defaultValue={historyPaperId ?? ""}>
                  <option value="">{t("workspaceAll")}</option>
                  <option value={historyPaperId ?? paperId ?? ""}>{t("workspacePaperOnly")}</option>
                </select>
              </label>
            ) : null}
          </ImportWorkspaceFilters>
          {workspacePage && workspacePage.total > 0 ? (
            <nav aria-label={t("workspacePages")} className="flex gap-4">
              <span>{t("workspaceRange", { first: workspacePage.workspaces.length ? (page - 1) * size + 1 : 0, last: Math.min(page * size, workspacePage.total), total: workspacePage.total })}</span>
              {page > 1 ? <Link href={pageHref(page - 1)}>{t("workspacePrevious")}</Link> : null}
              <span>{t("workspacePage", { page, total: Math.max(1, Math.ceil(workspacePage.total / size)) })}</span>
              {page * size < workspacePage.total ? <Link href={pageHref(page + 1)}>{t("workspaceNext")}</Link> : null}
            </nav>
          ) : null}
        </>
      }
      noFilterMatches={Boolean((search || subjectId || year || status || historyPaperId || archivedOnly) && workspacePage?.total === 0)}
      canEdit={hasContentDraftWrite(context.access)}
      canPermanentlyDelete={hasAdminPermission(context.access, "content.edit")}
      examPaperId={paper?.id ?? paperId ?? undefined}
      subjects={subjects}
      archivedOnly={archivedOnly}
      targetPaper={
        paper
          ? {
              id: paper.id,
              subjectId: paper.subjectId,
              subjectName: paper.subjectName,
              year: paper.year,
              paperType: paper.paperType,
              examBody: paper.examBody,
              examination: paper.examination,
              session: paper.session,
              countryCode: paper.countryCode,
              paperNumber: paper.paperNumber,
              status: paper.status,
              questionCount: paper.readiness.memberCount,
            }
          : null
      }
    />
  );
}
