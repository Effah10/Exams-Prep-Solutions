import Link from "next/link";
import type { ReactNode } from "react";
import { getFormatter, getTranslations } from "next-intl/server";

import { ArrowLeft, ChevronDown, FileText } from "@/components/ui/server-icons";
import { Banner } from "@/components/admin/content/content-parts";
import { ImportListMenu } from "@/components/admin/import/import-removal";
import { GuidedImportWizard, type GuidedImportTargetPaper } from "@/components/admin/import/guided-import-wizard";
import { PageTutorial } from "@/components/page-tutorial/page-tutorial";
import { ImportCentreHeading } from "./import-centre-heading";
import { ImportHistoryRetry } from "./import-history-retry";
import { ImportWorkspace } from "@/components/admin/import/import-workspace";
import { ImportWorkspaceCheckbox, ImportWorkspaceSelection } from "@/components/admin/import/import-workspace-selection";
import common from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import type { ImportBatchListItem, ImportBatchRecord, ImportPaperOption, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
import type { ImportRemovalPreview } from "@/lib/import/import-batch-actions";
import {
  importEmptyProgressKind,
  importLifecycleBadge,
  importLifecyclePrimaryAction,
  importListProgress,
  importWorkspaceLifecycle,
  type ImportWorkspaceLifecycle,
} from "@/lib/import/batch-rules";
import { paperDisplayName, parseExamPaperSession } from "@/lib/content/exam-paper-rules";

const PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;
export type ImportWorkspaceListEntry = {
  id: string;
  batchIds: string[];
  paperIds: string[];
  completed: boolean;
  lifecycle?: ImportWorkspaceLifecycle;
  hasPublishedPaper?: boolean;
  updatedAt?: string;
  papers?: Array<{
    id: string; subject: string; title: string | null; year: number | null;
    type: string; number: string | null; body: string | null; examination: string | null;
    session: string | null; country: string | null; status?: string | null;
  }>;
};

function workspaceLifecycleFallback(workspace: ImportWorkspaceListEntry) {
  if (workspace.hasPublishedPaper) return "published";
  return workspace.lifecycle ?? "in_review";
}

function batchLifecycleInput(batch: ImportBatchListItem, archivedOnly: boolean) {
  const progress = batch.progress ?? { total: 0, saved: 0, skipped: 0, ready: 0, needs: 0 };
  return {
    archived: archivedOnly || batch.status === "abandoned",
    storedStatus: batch.status,
    documentRole: batch.documentRole,
    answerEntryCount: batch.answerEntryCount,
    progress,
    questionsAttachedToPaper: batch.questionsAttachedToPaper,
    hasPaperLink: batch.hasPaperLink,
    paperStatus: batch.paperStatus,
    rejectionCode: batch.rejectionCode,
    extractedAt: batch.extractedAt,
  };
}

function primaryActionLabel(
  action: ReturnType<typeof importLifecyclePrimaryAction>,
  t: Awaited<ReturnType<typeof getTranslations<"admin.import">>>,
) {
  switch (action) {
    case "resume":
      return t("resume");
    case "link_paper":
      return t("lifecycleActions.linkPaper");
    case "open_paper":
      return t("lifecycleActions.openPaper");
    case "view_paper":
      return t("lifecycleActions.viewPaper");
    case "recover":
      return t("lifecycleActions.recover");
    default:
      return t("openImport");
  }
}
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
  batch: Pick<ImportBatchListItem, "examPaperId" | "hasPaperLink" | "paperTitle" | "paperSubject" | "paperYear" | "paperSession">,
  typeLabel: string | null,
  sessionLabel: string | null,
  noPaper: string,
  unknown: string,
) {
  if (!batch.examPaperId && !batch.hasPaperLink) return noPaper;
  const hasDetails = Boolean(batch.paperSubject || batch.paperYear || sessionLabel || typeLabel);
  if (hasDetails) {
    return paperDisplayName({
      subjectName: batch.paperSubject,
      year: batch.paperYear,
      sessionLabel,
      typeLabel,
    });
  }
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
  listFooter,
  filterHref = importHref,
  noFilterMatches = false,
  selectionKey,
  openUploadWizard = false,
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
  listFooter?: ReactNode;
  filterHref?: string;
  noFilterMatches?: boolean;
  selectionKey?: string;
  openUploadWizard?: boolean;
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
  const wizard = canEdit ? <GuidedImportWizard subjects={subjects} examPaperId={examPaperId} targetPaper={targetPaper} /> : undefined;
  const openWizard = Boolean(examPaperId) || openUploadWizard;
  const header = listControls ? (
    <ImportCentreHeading title={t("centreTitle")} description={t("centreDescription")} newLabel={t("centreNew")}
      closeLabel={t("centreHideWizard")} initialOpen={openWizard} wizard={wizard} />
  ) : (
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
      {wizard}
      <nav className={styles.filters} aria-label={t("archivedFilter")} data-testid="import-archived-filter">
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
      </nav>
    </>
  );
  const peerCompareGroups = (() => {
    if (!workspaces?.length) return [] as Array<{ key: string; rows: Array<{
      workspaceId: string;
      paperId: string;
      subject: string;
      year: number | null;
      session: string | null;
      status: string;
      hash: string;
      batchId: string;
      membershipHint: number;
    }> }>;
    const buckets = new Map<string, Array<{
      workspaceId: string;
      paperId: string;
      subject: string;
      year: number | null;
      session: string | null;
      status: string;
      hash: string;
      batchId: string;
      membershipHint: number;
    }>>();
    for (const workspace of workspaces) {
      const documents = workspace.batchIds.flatMap((id) => {
        const batch = batchesById.get(id);
        return batch ? [batch] : [];
      });
      const paper = workspace.papers?.[0];
      const subject = paper?.subject ?? documents.find((batch) => batch.paperSubject)?.paperSubject ?? "";
      const year = paper?.year ?? documents.find((batch) => batch.paperYear != null)?.paperYear ?? null;
      if (!subject || year == null) continue;
      const key = `${subject.toLowerCase()}::${year}`;
      const primary = documents.find((batch) => batch.documentRole !== "answers") ?? documents[0];
      const list = buckets.get(key) ?? [];
      list.push({
        workspaceId: workspace.id,
        paperId: paper?.id ?? workspace.paperIds[0] ?? "",
        subject,
        year,
        session: paper?.session ?? primary?.paperSession ?? null,
        status: paper?.status ?? primary?.paperStatus ?? workspaceLifecycleFallback(workspace),
        hash: primary?.sourceSha256 ? `${primary.sourceSha256.slice(0, 12)}…` : "—",
        batchId: primary?.id ?? "",
        membershipHint: primary?.progress?.saved ?? 0,
      });
      buckets.set(key, list);
    }
    return [...buckets.entries()]
      .filter(([, rows]) => rows.length > 1)
      .map(([key, rows]) => ({ key, rows }));
  })();

  const workspaceRows = (
    <>
      {peerCompareGroups.length ? (
        <section className={styles.notice} data-testid="import-peer-compare" aria-label={t("peerCompareTitle")}>
          <p><strong>{t("peerCompareTitle")}</strong></p>
          <p className={styles.hint}>{t("peerCompareHint")}</p>
          {peerCompareGroups.map((group) => (
            <ul key={group.key} className={styles.centreDocumentRows}>
              {group.rows.map((row) => (
                <li key={`${row.workspaceId}-${row.paperId || row.batchId}`}>
                  {row.subject} · {row.year}
                  {(() => {
                    const key = parseExamPaperSession(row.session);
                    return key ? ` · ${papersT(`sessions.${key}`)}` : " · —";
                  })()}
                  {" · "}{row.status || "—"}
                  {" · "}{t("peerCompareIds", { paper: row.paperId || "—", batch: row.batchId || "—", hash: row.hash, links: row.membershipHint })}
                </li>
              ))}
            </ul>
          ))}
        </section>
      ) : null}
      {!batches ? (
        <ImportHistoryRetry />
      ) : batches.length ? (
        <div className={workspaces ? styles.centreRows : styles.list}>
          {(workspaces ?? [{ id: "documents", batchIds: batches.map((batch) => batch.id), paperIds: [], completed: false }]).map((workspace: ImportWorkspaceListEntry) => {
            const documents = workspace.batchIds.flatMap((id) => {
              const batch = batchesById.get(id);
              return batch ? [batch] : [];
            });
            const paper = documents.find((batch) => batch.paperSubject);
            const documentLifecycles = documents.map((batch) => importWorkspaceLifecycle(batchLifecycleInput(batch, archivedOnly)));
            const workspaceLifecycle =
              workspace.lifecycle ??
              (archivedOnly
                ? "archived"
                : documentLifecycles.includes("in_review") || documentLifecycles.includes("awaiting_extraction")
                  ? documentLifecycles.includes("in_review")
                    ? "in_review"
                    : "awaiting_extraction"
                  : documentLifecycles.includes("published") && documentLifecycles.every((life) => life === "published" || life === "answers_only")
                    ? "published"
                    : documentLifecycles.includes("saved_linked") && !documentLifecycles.includes("saved_unlinked")
                      ? "saved_linked"
                      : documentLifecycles.includes("saved_unlinked") || documentLifecycles.includes("saved_linked") || documentLifecycles.includes("published")
                        ? "saved_unlinked"
                        : documentLifecycles.includes("failed") || documentLifecycles.includes("extraction_failed")
                          ? "failed"
                          : documentLifecycles[0] ?? "no_questions");
            const publishedLive =
              workspace.hasPublishedPaper === true ||
              workspace.papers?.some((entry) => entry.status === "published") === true ||
              documents.some((batch) => batch.paperStatus === "published");
            const resume =
              documents.find((batch) => {
                const life = importWorkspaceLifecycle(batchLifecycleInput(batch, archivedOnly));
                return life === "in_review" || life === "awaiting_extraction" || life === "failed" || life === "extraction_failed";
              }) ??
              documents.find((batch) => batch.documentRole !== "answers") ??
              documents[0];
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
              const lifecycle = importWorkspaceLifecycle(batchLifecycleInput(batch, archivedOnly));
              const badge = importLifecycleBadge(lifecycle);
              const action = importLifecyclePrimaryAction(lifecycle);
              const progressKind = importListProgress(progress);
              const emptyKind = importEmptyProgressKind(batchLifecycleInput(batch, archivedOnly));
              const rejectionKey = batch.rejectionCode && batch.rejectionCode in REJECTION_KEYS ? REJECTION_KEYS[batch.rejectionCode as keyof typeof REJECTION_KEYS] : null;
              const typeLabel = batch.documentKind ? papersT(`types.${batch.documentKind}`) : t("notSet");
              const paperTarget = batch.examPaperId ? `${adminRoutes.examPapers}/${batch.examPaperId}` : `${importHref}/${batch.id}`;
              const actionHref =
                action === "open_paper" || action === "view_paper" || action === "link_paper"
                  ? paperTarget
                  : `${importHref}/${batch.id}`;
              const uploadedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(batch.createdAt));
              const duplicatePeers = documents.filter(
                (peer) =>
                  peer.id !== batch.id &&
                  peer.sourceSha256 &&
                  batch.sourceSha256 &&
                  peer.sourceSha256 === batch.sourceSha256,
              );
              return (
                <article key={batch.id} className={styles.row} data-testid="import-list-row" data-lifecycle={lifecycle}>
                  <div className={styles.rowMain}>
                    <Link href={`${importHref}/${batch.id}`} className={common.nameLink}>{batch.sourceFilename}</Link>
                    <p className={styles.rowMeta}>
                      <span>{batch.paperSubject || t("notSet")}</span>
                      <span>{batch.paperYear ? String(batch.paperYear) : t("notSet")}</span>
                      <span>{typeLabel}</span>
                      <span>{t("uploadedAt", { date: uploadedAt })}</span>
                    </p>
                    {emptyKind === "extraction_failed" || lifecycle === "failed" ? (
                      <p className={styles.hint}>{rejectionKey ? t(`errors.${rejectionKey}`) : t("failedEmpty")}</p>
                    ) : null}
                    {emptyKind === "answers_only" ? (
                      <p className={styles.hint} data-testid="import-list-empty-progress">
                        {t("emptyProgress.answers_only", { count: batch.answerEntryCount ?? 0 })}
                      </p>
                    ) : null}
                    {emptyKind === "awaiting_extraction" ? (
                      <p className={styles.hint} data-testid="import-list-empty-progress">{t("emptyProgress.awaiting_extraction")}</p>
                    ) : null}
                    {emptyKind === "no_questions" ? (
                      <p className={styles.hint} data-testid="import-list-empty-progress">{t("emptyProgress.no_questions")}</p>
                    ) : null}
                    {!emptyKind && progress.total > 0 ? (
                      <p className={styles.hint} data-testid="import-list-progress-detail">
                        {t("listProgressDetail", {
                          saved: progress.saved,
                          ready: progress.ready,
                          needs: progress.needs,
                          total: progress.total,
                        })}
                      </p>
                    ) : null}
                    {duplicatePeers.length ? (
                      <p className={styles.hint} data-testid="import-duplicate-hint">
                        {t("duplicateCompareHint", { count: duplicatePeers.length })}
                      </p>
                    ) : null}
                  </div>
                  <span className={styles.listBadge} data-status={badge} data-testid="import-list-badge">{t(`listBadges.${badge}`)}</span>
                  <span className={styles.hint} data-testid="import-list-counts">
                    {emptyKind === "answers_only"
                      ? t("emptyProgress.answers_only", { count: batch.answerEntryCount ?? 0 })
                      : emptyKind
                        ? t(`emptyProgress.${emptyKind}`)
                      : progressKind === "none"
                        ? "—"
                      : t(`listProgress.${progressKind}`, {
                          count: progressKind === "drafts" ? progress.saved : progress[progressKind],
                        })}
                  </span>
                  <div className={styles.rowActions}>
                    <Link href={actionHref} className={common.buttonSecondary}>{primaryActionLabel(action, t)}</Link>
                    <ImportListMenu
                      batchId={batch.id}
                      removed={lifecycle === "archived"}
                      canEdit={canEdit}
                      canPermanentlyDelete={canPermanentlyDelete}
                      paperId={batch.examPaperId ?? undefined}
                      paperHref={batch.examPaperId ? `${adminRoutes.examPapers}/${batch.examPaperId}` : undefined}
                    />
                  </div>
                </article>
              );
            });
            if (!workspaces) return <section key={workspace.id} className={styles.list}>{documentRows}</section>;
            if (!resume) return null;
            const badge = importLifecycleBadge(workspaceLifecycle);
            const action = importLifecyclePrimaryAction(workspaceLifecycle);
            const actionHref =
              (action === "open_paper" || action === "view_paper" || action === "link_paper") && (workspace.paperIds[0] || resume.examPaperId)
                ? `${adminRoutes.examPapers}/${workspace.paperIds[0] || resume.examPaperId}`
                : `${importHref}/${resume.id}`;
            const combined = new Set(workspace.papers?.map((entry) => entry.type)).size > 1;
            const type = combined ? t("centrePaired")
              : paperType && PAPER_TYPES.includes(paperType) ? papersT(`types.${paperType}`) : null;
            const emptyWorkspace =
              counts.total === 0 &&
              documents.every((batch) => batch.documentRole === "answers" || (batch.progress?.total ?? 0) === 0);
            return (
              <section key={workspace.id} className={styles.centreRow} data-testid="import-workspace-row" data-lifecycle={workspaceLifecycle}>
                {canEdit ? <ImportWorkspaceCheckbox id={workspace.id} name={t("workspaceSelect", { name: resume.sourceFilename })} /> : null}
                <span className={styles.centreRowIcon}><FileText size={23} aria-hidden="true" /></span>
                <div className={styles.centreRowMain}>
                  <h2>{(() => {
                    const sessionKey = parseExamPaperSession(workspace.papers?.[0]?.session ?? paper?.paperSession);
                    const sessionLabel = sessionKey ? papersT(`sessions.${sessionKey}`) : null;
                    const title = [
                      workspace.papers?.[0]?.subject ?? paper?.paperSubject,
                      workspace.papers?.[0]?.year ?? paper?.paperYear,
                      sessionLabel,
                    ].filter(Boolean).join(" · ");
                    return title || resume.sourceFilename;
                  })()}</h2>
                  <div className={styles.centreRowMeta}>
                    {type ? <span>{type}</span> : null}
                    {(() => {
                      const sessionKey = parseExamPaperSession(workspace.papers?.[0]?.session ?? paper?.paperSession);
                      if (!sessionKey) return null;
                      return <span data-testid="import-workspace-session">{papersT(`sessions.${sessionKey}`)}</span>;
                    })()}
                    {emptyWorkspace ? (
                      <span data-testid="import-workspace-empty-progress">
                        {documents.some((batch) => batch.documentRole === "answers")
                          ? t("emptyProgress.answers_only", {
                              count: documents.reduce((sum, batch) => sum + (batch.answerEntryCount ?? 0), 0),
                            })
                          : workspaceLifecycle === "awaiting_extraction"
                            ? t("emptyProgress.awaiting_extraction")
                            : workspaceLifecycle === "extraction_failed"
                              ? t("emptyProgress.extraction_failed")
                              : t("emptyProgress.no_questions")}
                      </span>
                    ) : (
                      <span>{t("centreSaved", counts)}</span>
                    )}
                    {counts.needs > 0 ? <span className={styles.centreAttention}>{t("centreAttention", { count: counts.needs })}</span> : null}
                    <details className={styles.centreDocuments}>
                      <summary>{t("workspaceDocuments", { count: documents.length })}<ChevronDown size={15} aria-hidden="true" /></summary>
                      <div className={styles.centreDocumentRows}>{documentRows}</div>
                    </details>
                  </div>
                  {workspace.updatedAt ? <time className={styles.centreDate} dateTime={workspace.updatedAt}>
                    {t("centreUpdated", { date: format.dateTime(new Date(workspace.updatedAt), { dateStyle: "medium", timeStyle: "short" }) })}
                  </time> : null}
                </div>
                <div className={styles.centreRowActions}>
                  <span className={styles.listBadge} data-status={badge} data-testid="import-workspace-badge">
                    {archivedOnly ? t("centreArchived") : t(`listBadges.${badge}`)}
                  </span>
                  {publishedLive && workspaceLifecycle === "in_review" ? (
                    <span className={styles.hint} data-testid="import-published-revision-note">{t("publishedRevisionNote")}</span>
                  ) : null}
                  <Link
                    href={actionHref}
                    className={common.buttonSecondary}
                    data-testid="import-workspace-primary-action"
                  >
                    {primaryActionLabel(action, t)}
                  </Link>
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <p className={listControls ? styles.centreEmpty : styles.hint}>{noFilterMatches ? t("workspaceNoMatches") : t("emptyList")}</p>
      )}
    </>
  );
  const history = canEdit && workspaces ? (
        <ImportWorkspaceSelection pageKey={selectionKey} groups={selectableGroups} archived={archivedOnly} canDelete={canPermanentlyDelete} labels={{
          selectAll: t("workspaceSelectAll"),
          selected: Array.from({ length: selectableGroups.length + 1 }, (_, count) => t("workspaceSelected", { count })),
          updated: t("workspaceUpdated"),
          restoreBody: t("workspaceRestoreBody"),
          deleteBody: t("workspaceDeleteBody"),
          eligible: t("workspaceDeleteEligible"),
          protected: t("workspaceDeleteProtected"),
          clearPage: t("workspaceClearArchivePage"),
        }} toolbar={listControls}>
          {workspaceRows}
        </ImportWorkspaceSelection>
  ) : <>{listControls}{workspaceRows}</>;
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      {header}
      {listControls ? <div className={styles.centreHistory}>{history}{listFooter}</div> : history}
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
  canPermanentlyDelete = false,
  destinationPaperId,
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
  canPermanentlyDelete?: boolean;
  destinationPaperId?: string;
  listHref?: string;
}) {
  const t = await getTranslations("admin.import");
  const sessionsT = await getTranslations("admin.examPapers.sessions");
  const batchSession = parseExamPaperSession(batch?.paperSession);
  const sessionLabel = batchSession ? sessionsT(batchSession) : null;
  const paperLabel = batch
    ? linkedPaperLabel(batch, await paperTypeLabel(batch.paperType), sessionLabel, t("noPaper"), t("linkedPaperUnknown"))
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
      ) : (
        <ImportWorkspace
          key={initialItemId}
          batch={batch}
          initialItemId={initialItemId}
          papers={papers}
          subjects={subjects}
          topics={topics}
          listHref={listHref}
          paperHref={paperHref}
          paperLabel={paperLabel ?? undefined}
          resume={resume}
          canPermanentlyDelete={canPermanentlyDelete}
          destinationPaperId={destinationPaperId}
        />
      )}
    </div>
  );
}
