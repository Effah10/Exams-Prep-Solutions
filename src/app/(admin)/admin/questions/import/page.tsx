import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";

import { ImportListView, type ImportWorkspaceListEntry } from "@/components/admin/import/import-views";
import { ImportWorkspaceDisplay, ImportWorkspaceFilters } from "@/components/admin/import/import-workspace-filters";
import styles from "@/components/admin/import/import.module.css";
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
  const openUploadWizard = value("upload") === "1";
  const year = /^\d{4}$/.test(value("year")) ? Number(value("year")) : null;
  const status = ["completed", "in_review", "saved_linked", "published"].includes(value("status")) ? value("status") : null;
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
  if (index.error) console.error("[import-history]", index.error.code ?? "unknown");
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
  const chips = [
    subjectId ? { key: "subject", label: subjects.find((subject) => subject.id === subjectId)?.name ?? t("workspaceSubject") } : null,
    year ? { key: "year", label: String(year) } : null,
    status ? {
      key: "status",
      label: t(
        status === "completed"
          ? "listBadges.drafts_saved"
          : status === "saved_linked"
            ? "listBadges.saved_linked"
            : status === "published"
              ? "listBadges.published"
              : "listBadges.in_review",
      ),
    } : null,
    historyPaperId ? { key: "historyPaper", label: t("workspacePaperOnly") } : null,
  ].filter((chip) => chip !== null);
  const totalPages = Math.max(1, Math.ceil((workspacePage?.total ?? 0) / size));
  return (
    <ImportListView
      batches={batches}
      workspaces={workspacePage?.workspaces}
      selectionKey={pageHref(page)}
      importHref={path}
      listControls={
          <ImportWorkspaceFilters path={path} destination={paperId} search={search} archived={archivedOnly} chips={chips}>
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
              <option value="saved_linked">{t("listBadges.saved_linked")}</option>
              <option value="published">{t("listBadges.published")}</option>
            </select></label>
            {paperId || historyPaperId ? (
              <label><span>{t("workspacePaperOnly")}</span>
                <select name="historyPaper" defaultValue={historyPaperId ?? ""}>
                  <option value="">{t("workspaceAll")}</option>
                  <option value={historyPaperId ?? paperId ?? ""}>{t("workspacePaperOnly")}</option>
                </select>
              </label>
            ) : null}
          </ImportWorkspaceFilters>
      }
      listFooter={workspacePage ? (
        <nav aria-label={t("workspacePages")} className={styles.centreFooter}>
          <span>{t("workspaceRange", { first: workspacePage.workspaces.length ? (page - 1) * size + 1 : 0, last: workspacePage.workspaces.length ? Math.min(page * size, workspacePage.total) : 0, total: workspacePage.total })}</span>
          <div>
            <ImportWorkspaceDisplay size={size} label={t("workspaceDisplay")} />
            {page > 1 ? <Link href={pageHref(page - 1)} scroll={false}>{t("workspacePrevious")}</Link> : <button disabled>{t("workspacePrevious")}</button>}
            <span>{t("workspacePage", { page, total: totalPages })}</span>
            {page < totalPages ? <Link className={styles.centreNext} href={pageHref(page + 1)} scroll={false}>{t("workspaceNext")}</Link> : <button disabled>{t("workspaceNext")}</button>}
          </div>
        </nav>
      ) : null}
      noFilterMatches={Boolean((search || subjectId || year || status || historyPaperId || archivedOnly) && workspacePage?.total === 0)}
      canEdit={hasContentDraftWrite(context.access)}
      canPermanentlyDelete={hasAdminPermission(context.access, "content.delete")}
      examPaperId={paper?.id ?? paperId ?? undefined}
      subjects={subjects}
      archivedOnly={archivedOnly}
      openUploadWizard={openUploadWizard}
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
              confirmedComponent: paper.confirmedComponent,
              status: paper.status,
              questionCount: paper.readiness.memberCount,
            }
          : null
      }
    />
  );
}
