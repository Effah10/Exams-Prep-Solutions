import Link from "next/link";
import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";

import { ArrowLeft } from "lucide-react";
import { Banner } from "@/components/admin/content/content-parts";
import { ImportListMenu } from "@/components/admin/import/import-removal";
import { GuidedImportWizard, type GuidedImportTargetPaper } from "@/components/admin/import/guided-import-wizard";
import { PageTutorial } from "@/components/page-tutorial/page-tutorial";
import { ImportWorkspace } from "@/components/admin/import/import-workspace";
import { ImportWorkspaceCheckbox, ImportWorkspaceSelection } from "@/components/admin/import/import-workspace-selection";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchListItem, ImportBatchRecord, ImportPaperOption, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
import type { ImportRemovalPreview } from "@/lib/import/import-batch-actions";
import { importListBadge, importListProgress, importListStatus } from "@/lib/import/batch-rules";
import { paperDisplayName } from "@/lib/content/exam-paper-rules";

const PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;
export type ImportWorkspaceListEntry = {
  id: string;
  batchIds: string[];
  paperIds: string[];
  completed: boolean;
  updatedAt?: string;
  papers?: Array<{
    id: string; subject: string; title: string | null; year: number | null;
    type: string; number: string | null; body: string | null; examination: string | null;
    session: string | null; country: string | null;
  }>;
};
const REJECTION_KEYS = {
  file_too_large: "file_too_large",
  macro_document: "macro_document",
  not_docx: "not_docx",
  malformed_xml: "malformed_xml",
  unreadable: "unreadable",
  storage_failed: "storageFailed",
  theory_storage_unavailable: "theoryStorageUnavailable",
  upload_failed: "uploadFailed",
} as const;

/** The same generated name the exam paper pages show; the stored title only when details are missing. */
export function linkedPaperLabel(
  batch: Pick<ImportBatchListItem, "examPaperId" | "paperTitle" | "paperSubject" | "paperYear">,
  typeLabel: string | null,
  noPaper: string,
  unknown: string,
) {
  if (!batch.examPaperId) return noPaper;
  const hasDetails = Boolean(batch.paperSubject || batch.paperYear || typeLabel);
  if (hasDetails) return paperDisplayName({ subjectName: batch.paperSubject, year: batch.paperYear, typeLabel });
  return batch.paperTitle || unknown;
}

function importListFilterHref(importHref: string, examPaperId: string | undefined, archived: boolean) {
  const [path, query = ""] = importHref.split("?");
  const params = new URLSearchParams(query);
  if (examPaperId) params.set("paper", examPaperId);
  if (archived) params.set("archived", "1");
  else params.delete("archived");
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

export async function paperTypeLabel(paperType: string | null) {
  const types = await getTranslations("admin.examPapers.types");
  return paperType && PAPER_TYPES.includes(paperType as (typeof PAPER_TYPES)[number]) ? types(paperType as (typeof PAPER_TYPES)[number]) : null;
}

export async function ImportListView({
  batches,
  canEdit,
  canPermanentlyDelete = canEdit,
  examPaperId,
  importHref = `${adminRoutes.questions}/import`,
  backHref = adminRoutes.questions,
  removalPreviews,
  allowRemovalCommit = true,
  subjects = [],
  targetPaper = null,
  archivedOnly = false,
  workspaces,
  listControls,
  filterHref = importHref,
  noFilterMatches = false,
  selectionKey,
}: {
  batches: ImportBatchListItem[] | null;
  canEdit: boolean;
  canPermanentlyDelete?: boolean;
  examPaperId?: string;
  papers?: ImportPaperOption[];
  subjects?: ImportSubjectOption[];
  importHref?: string;
  backHref?: string;
  removalPreviews?: Record<string, ImportRemovalPreview>;
  allowRemovalCommit?: boolean;
  targetPaper?: GuidedImportTargetPaper | null;
  archivedOnly?: boolean;
  workspaces?: ImportWorkspaceListEntry[];
  listControls?: ReactNode;
  filterHref?: string;
  noFilterMatches?: boolean;
  selectionKey?: string;
}) {
  const t = await getTranslations("admin.import");
  const papersT = await getTranslations("admin.examPapers");
  const format = await getFormatter();
  const tutorialSteps = [
    { title: t("tutorial.steps.prepareTitle"), body: t("tutorial.steps.prepareBody") },
    { title: t("tutorial.steps.uploadTitle"), body: t("tutorial.steps.uploadBody") },
    { title: t("tutorial.steps.reviewTitle"), body: t("tutorial.steps.reviewBody") },
    { title: t("tutorial.steps.saveTitle"), body: t("tutorial.steps.saveBody") },
    { title: t("tutorial.steps.publishTitle"), body: t("tutorial.steps.publishBody") },
  ];
  const tutorialNotes = [
    { term: t("tutorial.notes.objectiveTerm"), body: t("tutorial.notes.objectiveBody") },
    { term: t("tutorial.notes.theoryTerm"), body: t("tutorial.notes.theoryBody") },
    { term: t("tutorial.notes.mixedTerm"), body: t("tutorial.notes.mixedBody") },
    { term: t("tutorial.notes.draftTerm"), body: t("tutorial.notes.draftBody") },
    { term: t("tutorial.notes.publishedTerm"), body: t("tutorial.notes.publishedBody") },
    { term: t("tutorial.notes.suggestionTerm"), body: t("tutorial.notes.suggestionBody") },
  ];
  const batchesById = new Map((batches ?? []).map((batch) => [batch.id, batch]));
  const selectableGroups = workspaces?.map((group) => ({
    id: group.id,
    documents: group.batchIds.flatMap((id) => {
      const batch = batchesById.get(id);
      return batch ? [{ id, name: batch.sourceFilename }] : [];
    }),
  })).filter((group) => group.documents.length > 0) ?? [];
  const header = (
    <>
      <Link href={backHref} className={common.backLink}>
        <ArrowLeft aria-hidden="true" size={15} />
        {t("backToQuestions")}
      </Link>
      <header className={styles.pageIntro}>
        <div>
          <div className={styles.titleRow}>
            <h1 className={dash.dashTitle}>{t("title")}</h1>
            <PageTutorial
              compact
              label={t("tutorial.label")}
              title={t("tutorial.title")}
              introduction={t("tutorial.introduction")}
              closeLabel={t("tutorial.close")}
              notesTitle={t("tutorial.notesTitle")}
              steps={tutorialSteps}
              notes={tutorialNotes}
            />
          </div>
          <p className={dash.subtitle}>{t("subtitle")}</p>
        </div>
      </header>
      {!canEdit ? <Banner tone="info">{t("viewOnly")}</Banner> : null}
      {canEdit ? <GuidedImportWizard subjects={subjects} examPaperId={examPaperId} targetPaper={targetPaper} /> : null}
      {!listControls ? <nav className={styles.filters} aria-label={t("archivedFilter")} data-testid="import-archived-filter">
        <Link
          href={importListFilterHref(filterHref, examPaperId, false)}
          className={styles.chip}
          data-active={archivedOnly ? undefined : true}
          aria-current={archivedOnly ? undefined : "page"}
        >
          {t("showActiveImports")}
        </Link>
        <Link
          href={importListFilterHref(filterHref, examPaperId, true)}
          className={styles.chip}
          data-active={archivedOnly ? true : undefined}
          aria-current={archivedOnly ? "page" : undefined}
        >
          {t("showArchivedImports")}
        </Link>
      </nav> : null}
      {listControls}
    </>
  );
  const workspaceRows = (
    <>
      {!batches ? (
        <Banner tone="error">{t("loadError")}</Banner>
      ) : batches.length ? (
        <div className={styles.list}>
          {(workspaces ?? [{ id: "documents", batchIds: batches.map((batch) => batch.id), paperIds: [], completed: false }]).map((workspace: ImportWorkspaceListEntry) => {
            const documents = workspace.batchIds.flatMap((id) => {
              const batch = batchesById.get(id);
              return batch ? [batch] : [];
            });
            const paper = documents.find((batch) => batch.paperSubject);
            const resume = documents.find((batch) => batch.documentRole !== "answers" && batch.status !== "completed") ?? documents[0];
            const paperType = (workspace.papers?.[0]?.type ?? paper?.paperType) as (typeof PAPER_TYPES)[number] | undefined;
            const counts = documents.reduce((total, batch) => {
              if (batch.documentRole !== "answers") {
                total.saved += batch.progress?.saved ?? 0;
                total.total += batch.progress?.total ?? 0;
                total.needs += batch.progress?.needs ?? 0;
              }
              return total;
            }, { saved: 0, total: 0, needs: 0 });
            const documentRows = documents.map((batch) => {
              const progress = batch.progress ?? { total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 };
              const status = importListStatus(batch.status, progress);
              const badge = importListBadge(status);
              const progressKind = importListProgress(progress);
              const emptyFailure = status === "failed" && progress.total === 0;
              const rejectionKey = batch.rejectionCode && batch.rejectionCode in REJECTION_KEYS ? REJECTION_KEYS[batch.rejectionCode as keyof typeof REJECTION_KEYS] : null;
              const typeLabel = batch.documentKind ? papersT(`types.${batch.documentKind}`) : t("notSet");
              const openLabel = status === "completed" || status === "failed" || status === "abandoned" ? t("openImport") : t("resume");
              const uploadedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(batch.createdAt));
              return (
                <article key={batch.id} className={styles.row} data-testid="import-list-row">
                  <div className={styles.rowMain}>
                    <Link href={`${importHref}/${batch.id}`} className={common.nameLink}>{batch.sourceFilename}</Link>
                    <p className={styles.rowMeta}>
                      <span>{batch.paperSubject || t("notSet")}</span>
                      <span>{batch.paperYear ? String(batch.paperYear) : t("notSet")}</span>
                      <span>{typeLabel}</span>
                      <span>{t("uploadedAt", { date: uploadedAt })}</span>
                    </p>
                    {emptyFailure ? <p className={styles.hint}>{rejectionKey ? t(`errors.${rejectionKey}`) : t("failedEmpty")}</p> : null}
                    {!emptyFailure && progress.total > 0 ? (
                      <p className={styles.hint} data-testid="import-list-progress-detail">
                        {t("listProgressDetail", {
                          saved: progress.saved,
                          ready: progress.ready,
                          needs: progress.needs,
                          total: progress.total,
                        })}
                      </p>
                    ) : null}
                  </div>
                  <span className={styles.listBadge} data-status={badge} data-testid="import-list-badge">{t(`listBadges.${badge}`)}</span>
                  <span className={styles.hint} data-testid="import-list-counts">
                    {batch.documentRole === "answers" && batch.answerEntryCount != null
                      ? t("answersReview.entriesCount", { count: batch.answerEntryCount })
                      : progressKind === "none"
                        ? "—"
                      : t(`listProgress.${progressKind}`, {
                          count: progressKind === "drafts" ? progress.saved : progress[progressKind],
                        })}
                  </span>
                  <div className={styles.rowActions}>
                    <Link href={`${importHref}/${batch.id}`} className={common.buttonSecondary}>{openLabel}</Link>
                    <ImportListMenu
                      batchId={batch.id}
                      removed={status === "abandoned"}
                      canEdit={canEdit}
                      canPermanentlyDelete={!workspaces && canPermanentlyDelete}
                      staticPreview={removalPreviews?.[batch.id] ?? null}
                      allowCommit={allowRemovalCommit !== false}
                    />
                  </div>
                </article>
              );
            });
            return <section key={workspace.id} className={styles.list} data-testid={workspaces ? "import-workspace-row" : undefined}>
              {workspaces ? (
                <header className={styles.row}>
                  <div className={styles.rowMain}>
                    <h2>{[workspace.papers?.[0]?.subject ?? paper?.paperSubject, workspace.papers?.[0]?.year ?? paper?.paperYear].filter(Boolean).join(" ") || t("workspaceUnassigned")}</h2>
                    {canEdit && documents.length ? <ImportWorkspaceCheckbox id={workspace.id} name={t("workspaceSelect", { name: documents[0].sourceFilename })} /> : null}
                    <p>{paperType && PAPER_TYPES.includes(paperType) ? `${papersT(`types.${paperType}`)} · ` : ""}{t("workspaceProgress", { ...counts, documents: documents.length })}</p>
                    {workspace.updatedAt ? <p><time dateTime={workspace.updatedAt}>{format.dateTime(new Date(workspace.updatedAt), { dateStyle: "medium", timeStyle: "short" })}</time></p> : null}
                    {workspace.paperIds.length > 1 ? workspace.paperIds.map((id, index) => {
                      const linkedPaper = workspace.papers?.find((entry) => entry.id === id);
                      const type = linkedPaper?.type as (typeof PAPER_TYPES)[number] | undefined;
                      const identity = linkedPaper && [
                        linkedPaper.title, linkedPaper.body, linkedPaper.examination, linkedPaper.session, linkedPaper.country,
                        type && PAPER_TYPES.includes(type) ? papersT(`types.${type}`) : null, linkedPaper.number,
                      ].filter(Boolean).join(" · ");
                      return (
                        <Link key={id} href={`${adminRoutes.examPapers}/${id}`} className={common.buttonSecondary}>
                          {identity || t("workspacePaperLink", { number: index + 1 })}
                        </Link>
                      );
                    }) : null}
                  </div>
                  <div className={styles.rowActions}>
                    <span className={styles.listBadge}>{workspace.completed ? t("listBadges.drafts_saved") : t("listBadges.in_review")}</span>
                    {resume ? <Link href={`${importHref}/${resume.id}`} className={common.buttonSecondary}>{workspace.completed ? t("openImport") : t("resume")}</Link> : null}
                  </div>
                </header>
              ) : null}
              {workspaces ? <details className={styles.workspaceDocuments}><summary>{t("workspaceDocuments", { count: documents.length })}</summary>{documentRows}</details> : documentRows}
            </section>;
          })}
        </div>
      ) : (
        <p className={styles.hint}>{noFilterMatches ? t("workspaceNoMatches") : t("emptyList")}</p>
      )}
    </>
  );
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      {header}
      {canEdit && workspaces ? (
        <ImportWorkspaceSelection key={selectionKey} groups={selectableGroups} archived={archivedOnly} canDelete={canPermanentlyDelete} labels={{
          selectAll: t("workspaceSelectAll"),
          selected: Array.from({ length: selectableGroups.length + 1 }, (_, count) => t("workspaceSelected", { count })),
          updated: t("workspaceUpdated"),
          restoreBody: t("workspaceRestoreBody"),
          deleteBody: t("workspaceDeleteBody"),
          eligible: t("workspaceDeleteEligible"),
          protected: t("workspaceDeleteProtected"),
          clearPage: t("workspaceClearArchivePage"),
        }}>
          {workspaceRows}
        </ImportWorkspaceSelection>
      ) : workspaceRows}
    </div>
  );
}

export async function ImportWorkspaceView({
  batch,
  initialItemId,
  papers,
  subjects = [],
  topics,
  paperHref,
  resume,
  readOnly = false,
  listHref = `${adminRoutes.questions}/import`,
}: {
  batch: ImportBatchRecord | null;
  initialItemId?: string;
  papers: ImportPaperOption[];
  subjects?: ImportSubjectOption[];
  topics: { id: string; name: string }[];
  paperHref?: string;
  resume?: boolean;
  readOnly?: boolean;
  listHref?: string;
}) {
  const t = await getTranslations("admin.import");
  const paperLabel = batch
    ? linkedPaperLabel(batch, await paperTypeLabel(batch.paperType), t("noPaper"), t("linkedPaperUnknown"))
    : null;
  if (!batch) {
    return (
      <div className={`${dash.dashboard} ${styles.page}`}>
        <Banner tone="error">{t("loadError")}</Banner>
        <Link href={listHref} className={common.buttonSecondary}>{t("backToList")}</Link>
      </div>
    );
  }
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <Link href={listHref} className={common.backLink}>
        <ArrowLeft aria-hidden="true" size={15} />
        {t("backToList")}
      </Link>
      {readOnly ? (
        <section className={styles.list}>
          <h1 className={dash.dashTitle}>{batch.sourceFilename}</h1>
          <Banner tone="info">{t("viewOnly")}</Banner>
          {paperHref && paperLabel ? <Link className={common.nameLink} href={paperHref}>{paperLabel}</Link> : null}
          <ol>
            {batch.items.map((item) => <li key={item.id}>{item.working.questionText}</li>)}
          </ol>
        </section>
      ) : <ImportWorkspace key={initialItemId} batch={batch} initialItemId={initialItemId} papers={papers} subjects={subjects} topics={topics} listHref={listHref} paperHref={paperHref} paperLabel={paperLabel ?? undefined} resume={resume} />}
    </div>
  );
}
