import { FileText, PencilLine, Plus } from "@/components/ui/server-icons";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { BackToPapers, ExamPaperForm, ExamPaperHeader } from "@/components/admin/content/exam-paper-form";
import { ExamPaperAnswersReview } from "@/components/admin/content/exam-paper-answers-review";
import { ExamPaperMarkingSchemePanel } from "@/components/admin/content/exam-paper-marking-scheme";
import { ObjectiveOptions } from "./objective-options";
import { ExamPaperStructurePanel } from "@/components/admin/content/exam-paper-structure-panel";
import { ImportProblemsPanel } from "@/components/admin/content/import-problems-panel";
import { ExamPaperStructureRecoveryPanel } from "@/components/admin/content/exam-paper-structure-recovery-panel";
import { ExamPaperMembers } from "@/components/admin/content/exam-paper-members";
import { Banner, EmptyPanel, PageHead } from "@/components/admin/content/content-parts";
import { ExamGroupAssociation } from "./exam-group-association";
import { ExamPaperCatalogue } from "@/components/admin/content/exam-paper-catalogue";
import { ExamPaperPagination } from "@/components/admin/content/exam-paper-pagination";
import type { BulkPaperRow } from "@/components/admin/content/exam-paper-bulk-list";
import { Button } from "@/components/ui/button";
import { displayCountryName } from "@/i18n/display";
import { adminRoutes } from "@/lib/constants/routes";
import {
  draftFromExamPaper,
  examPaperFilterQuery,
  paperDisplayName,
  type ExamPaperDeleteState,
  type ExamPaperFilters,
  type ExamPaperFormState,
  type ExamPaperListItem,
  type ExamPaperNotice,
  type ExamPaperMembershipState,
  type ExamPaperMemberFilter,
  type ExamPaperRecord,
  type ExamPaperStatusState,
} from "@/lib/content/exam-paper-rules";
import type { ExamPaperQuestionCandidate } from "@/lib/content/exam-paper-supabase";
import { parsePaperSourceClassification } from "@/lib/content/paper-source";
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";

type SaveAction = (state: ExamPaperFormState, formData: FormData) => Promise<ExamPaperFormState>;
type StatusAction = (state: ExamPaperStatusState, formData: FormData) => Promise<ExamPaperStatusState>;
type MemberAction = (state: ExamPaperMembershipState, formData: FormData) => Promise<ExamPaperMembershipState>;
type DeleteAction = (state: ExamPaperDeleteState, formData: FormData) => Promise<ExamPaperDeleteState>;

function withQuery(href: string, updates: Record<string, string | null>) {
  const [path, query = ""] = href.split("#")[0].split("?");
  const params = new URLSearchParams(query);
  for (const [key, value] of Object.entries(updates)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  const next = params.toString();
  return next ? `${path}?${next}` : path;
}

function paperName(paper: Pick<ExamPaperListItem, "subjectName" | "year" | "paperType">, typeLabel: string | null) {
  return paperDisplayName({ subjectName: paper.subjectName, year: paper.year, typeLabel });
}

export async function ExamPaperListView({
  papers,
  subjects,
  filters,
  total = papers?.length ?? 0,
  page = 1,
  totalPages = 1,
  groupTotal = 0,
  groups = [],
  yearOptions = [],
  canEdit,
  canChangeStatus = canEdit,
  canPermanentlyDelete = false,
  notice,
  paperHref,
  newHref = `${adminRoutes.examPapers}/new`,
  statusAction,
  deleteAction,
}: {
  papers: ExamPaperListItem[] | null;
  subjects: AdminSubjectRow[] | null;
  filters: ExamPaperFilters;
  total?: number;
  page?: number;
  totalPages?: number;
  groupTotal?: number;
  groups?: Array<{ key: string; paperIds: string[]; subjectName: string; year: number | null; session: string | null; countryCode?: string | null; structureConfirmed: boolean; expectedCount: number | null; confirmedGroupId: string | null; availableCount?: number; publishedCount?: number; draftCount?: number; expectedComponents?: string[]; linkedComponents?: string[] }>;
  yearOptions?: number[];
  canEdit: boolean;
  canChangeStatus?: boolean;
  canPermanentlyDelete?: boolean;
  notice?: ExamPaperNotice;
  paperHref?: (id: string) => string;
  newHref?: string;
  statusAction?: StatusAction;
  deleteAction?: DeleteAction;
}) {
  const t = await getTranslations("admin.examPapers");
  const archivedView = filters.view === "archived";
  const hasSearchOrFilters = Boolean(
    filters.q || filters.subjectId || filters.year || filters.type || filters.session || (filters.status && filters.status !== "archived"),
  );
  const clearSearchHref = withQuery(adminRoutes.examPapers, {
    q: null,
    subject: filters.subjectId || null,
    year: filters.year ? String(filters.year) : null,
    type: filters.type || null,
    session: filters.session || null,
    status: archivedView ? null : filters.status === "draft" || filters.status === "published" ? filters.status : null,
    view: archivedView ? "archived" : null,
    page: null,
    size: filters.pageSize === 10 ? null : String(filters.pageSize),
  });
  const years =
    yearOptions.length > 0
      ? yearOptions
      : [...new Set((papers ?? []).map((paper) => paper.year).filter((year): year is number => year != null))].sort(
          (a, b) => b - a,
        );

  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <div className={styles.catalogueActions}>
            {canEdit && <Button href={newHref} data-testid="exam-paper-new">
              <Plus aria-hidden="true" size={16} /> {t("newPaper")}
            </Button>}
            {subjects && canChangeStatus && <ExamGroupAssociation canEdit={canChangeStatus} subjects={subjects} yearOptions={years} />}
          </div>
        }
      />
      {/* Sticky ?notice=deleted is no longer used for draft-reset (client toast). Keep for legacy redirects only. */}
      {notice === "deleted" ? <Banner tone="success">{t("notices.deleted")}</Banner> : null}
      {!papers || !subjects ? (
        <Banner tone="error">{t("loadError")}</Banner>
      ) : (
        <>
          <ExamPaperCatalogue
            filters={filters}
            subjects={subjects}
            yearOptions={years}
            total={total}
            canChangeStatus={canChangeStatus}
            groupTotal={groupTotal}
            groups={groups}
            rows={papers.map((paper) => {
              const typeLabel = paper.paperType ? t(`types.${paper.paperType}`) : null;
              const name = paperName(paper, typeLabel);
              const from = examPaperFilterQuery(filters, { includePage: true });
              const href = paperHref
                ? paperHref(paper.id)
                : `${adminRoutes.examPapers}/${paper.id}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
              const canDeleteDraft =
                canPermanentlyDelete &&
                paper.status === "draft" &&
                paper.readiness.deleteBlocker !== "published" &&
                paper.readiness.deleteBlocker !== "archived";
              return {
                id: paper.id,
                name,
                subjectName: paper.subjectName,
                year: paper.year,
                paperType: paper.paperType,
                typeLabel,
                session: paper.session,
                sessionLabel: paper.session ? t(`sessions.${paper.session}`) : t("sessionMissing"),
                questionCount: paper.readiness.memberCount,
                status: paper.status,
                href,
                canDelete: canDeleteDraft,
                filterQuery: from,
                title: paper.title,
                countryCode: paper.countryCode,
                examBody: paper.examBody,
                examination: paper.examination,
                sourceClassification: paper.sourceClassification ?? null,
                candidateCategory: paper.candidateCategory ?? null,
                examVersion: paper.examVersion ?? null,
                structureProfile: paper.structureProfile ?? null,
                structureLabel: paper.structureLabel ?? null,
                structureComponents: paper.structureComponents ?? null,
                paperNumber: paper.paperNumber,
                durationMinutes: paper.durationMinutes ?? null,
              } satisfies BulkPaperRow;
            })}
          />
          {papers.length === 0 ? (
            hasSearchOrFilters ? (
              <EmptyPanel
                icon={FileText}
                title={t("emptyFilteredTitle")}
                body={filters.q ? t("emptyFilteredSearchBody") : t("emptyFilteredBody")}
                action={
                  filters.q ? (
                    <Button href={clearSearchHref} variant="secondary">
                      {t("clearSearch")}
                    </Button>
                  ) : (
                    <Button
                      href={withQuery(adminRoutes.examPapers, {
                        q: null,
                        subject: null,
                        year: null,
                        type: null,
                        session: null,
                        status: null,
                        view: archivedView ? "archived" : null,
                        page: null,
                        size: filters.pageSize === 10 ? null : String(filters.pageSize),
                      })}
                      variant="secondary"
                    >
                      {t("clearFilters")}
                    </Button>
                  )
                }
              />
            ) : (
              <EmptyPanel
                icon={FileText}
                title={archivedView ? t("emptyArchivedTitle") : t("emptyTitle")}
                body={archivedView ? t("emptyArchivedBody") : t("emptyBody")}
                action={!archivedView && canEdit ? <Button href={newHref}><Plus aria-hidden="true" size={16} /> {t("newPaper")}</Button> : undefined}
              />
            )
          ) : (
            <ExamPaperPagination filters={filters} page={page} totalPages={totalPages} total={total} shown={papers.length} />
          )}
        </>
      )}
    </div>
  );
}

export async function ExamPaperNewView({
  subjects,
  saveAction,
  listHref = adminRoutes.examPapers,
}: {
  subjects: AdminSubjectRow[] | null;
  saveAction: SaveAction;
  listHref?: string;
}) {
  const t = await getTranslations("admin.examPapers");
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <header className={styles.head}>
        <BackToPapers href={listHref} />
        <h1 className={dash.dashTitle}>{t("newTitle")}</h1>
      </header>
      {!subjects ? <Banner tone="error">{t("loadError")}</Banner> : <ExamPaperForm action={saveAction} subjects={subjects} cancelHref={listHref} />}
    </div>
  );
}

function SummaryItem({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return <div className={wide ? styles.wide : undefined}><dt>{label}</dt><dd>{value}</dd></div>;
}

export async function ExamPaperDetailView({
  paper,
  subjects,
  candidates,
  notice,
  canEdit,
  canDeletePaper = canEdit,
  canPublish,
  saveAction,
  statusAction,
  addQuestionsAction,
  saveMemberAction,
  moveMemberAction,
  removeMemberAction,
  marksAction,
  deleteAction,
  listHref = adminRoutes.examPapers,
  pageHref,
  returnQuery,
  questionQuery,
  tab = "questions",
  editing = false,
  adding = false,
  memberFilter = "all",
  reviewQuestionId = null,
  answerReviewRows = null,
  recovering = false,
  documents = [],
  reconciliation = null,
}: {
  paper: ExamPaperRecord;
  subjects: AdminSubjectRow[];
  candidates: ExamPaperQuestionCandidate[];
  notice?: ExamPaperNotice;
  canEdit: boolean;
  canDeletePaper?: boolean;
  canPublish: boolean;
  saveAction: SaveAction;
  statusAction: StatusAction;
  addQuestionsAction: MemberAction;
  saveMemberAction: MemberAction;
  moveMemberAction: MemberAction;
  removeMemberAction: MemberAction;
  marksAction: MemberAction;
  deleteAction: DeleteAction;
  listHref?: string;
  pageHref?: string;
  returnQuery?: string;
  questionQuery?: string;
  tab?: "questions" | "details";
  editing?: boolean;
  adding?: boolean;
  memberFilter?: ExamPaperMemberFilter;
  reviewQuestionId?: string | null;
  recovering?: boolean;
  documents?: { id: string; filename: string }[];
  reconciliation?: import("@/lib/import/reconcile-supabase").Reconciliation | null;
  answerReviewRows?: import("@/lib/content/paper-answers-review").PaperAnswerReviewRow[] | null;
}) {
  const t = await getTranslations("admin.examPapers");
  const locale = await getLocale();
  const currentHref = pageHref ?? `${adminRoutes.examPapers}/${paper.id}${returnQuery ? `?from=${encodeURIComponent(returnQuery)}` : ""}`;
  const canModify = canEdit && paper.status !== "archived" && (paper.status !== "published" || canPublish);
  const typeLabel = paper.paperType ? t(`types.${paper.paperType}`) : null;
  const name = paperName(paper, typeLabel);
  const tb = await getTranslations("admin.englishBuilder");
  const ts = await getTranslations("admin.examStructure");
  const source = parsePaperSourceClassification(paper.sourceClassification);
  const country = paper.countryCode === "REGIONAL" ? t("regional") : paper.countryCode ? displayCountryName(paper.countryCode, locale) : "";

  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <ExamPaperHeader
        title={name}
        backHref={listHref}
        paper={paper}
        publishPermission={canPublish}
        canEdit={canEdit}
        canDeletePaper={canDeletePaper}
        returnQuery={returnQuery}
        tab={tab}
        editing={editing}
        pageHref={currentHref}
        statusAction={statusAction}
        deleteAction={deleteAction}
      />
      {notice && notice !== "deleted" ? <Banner tone="success">{t(`notices.${notice}`)}</Banner> : null}
      {!canEdit ? <Banner tone="info">{t("readOnly")}</Banner> : null}
      {canEdit && !canModify ? <Banner tone="info">{t(paper.status === "archived" ? "archivedReadOnly" : "publishedReadOnly")}</Banner> : null}
      {paper.paperType === "mixed" &&
        (paper.sectionADurationMinutes == null || paper.sectionBDurationMinutes == null) ? (
          <Banner tone="info">{t("readiness.section_a_duration_minutes")}</Banner>
        ) : null}
      <nav className={styles.tabs} aria-label={t("sectionsLabel")}>
        <Link href={withQuery(currentHref, { tab: "questions", edit: null, add: null, memberFilter: null, show: null })} aria-current={tab === "questions" ? "page" : undefined}>
          {t("questionsTab")} <span className={styles.tabCount}>{paper.readiness.memberCount}</span>
        </Link>
        <Link href={withQuery(currentHref, { tab: "details", edit: null, add: null, memberFilter: null, show: null })} aria-current={tab === "details" ? "page" : undefined}>{t("detailsTab")}</Link>
        <Link href={withQuery(currentHref, { tab: "preview" })}>{t("studentPaperPreview")}</Link>
      </nav>
      {tab === "details" ? (
        <>
          {editing && canModify ? (
            <section className={styles.panel} aria-labelledby="paper-details-title">
              <div className={styles.panelHead}>
                <h2 id="paper-details-title">{t("editDetails")}</h2>
              </div>
              <ExamPaperForm action={saveAction} paper={draftFromExamPaper(paper)} published={paper.status === "published"} questions={paper.members.map((member) => ({ questionId: member.questionId, sourceNumber: member.sourceNumber }))} subjects={subjects} cancelHref={withQuery(currentHref, { tab: "details", edit: null })} returnQuery={returnQuery} editing />
            </section>
          ) : (
            <section className={styles.panel} aria-labelledby="paper-details-title">
              <div className={styles.panelHead}>
                <h2 id="paper-details-title">{t("detailsTab")}</h2>
                {canModify ? (
                  <Link href={withQuery(currentHref, { tab: "details", edit: "1" })} className={`${styles.btn} ${styles.btnSecondary}`}>
                    <PencilLine aria-hidden="true" size={16} /> {t("editDetails")}
                  </Link>
                ) : null}
              </div>
              <dl className={styles.summaryList}>
                <SummaryItem label={t("fields.subject")} value={paper.subjectName} />
                <SummaryItem label={t("fields.year")} value={paper.year ? String(paper.year) : t("unspecified")} />
                <SummaryItem label={t("fields.paperType")} value={typeLabel ?? t("unspecified")} />
                <SummaryItem label={t("summaryDuration")} value={paper.durationMinutes ? t("timeMinutes", { count: paper.durationMinutes }) : t("unspecified")} />
                <SummaryItem label={t("questionsInPaper")} value={t("questionCount", { count: paper.readiness.memberCount })} />
                <SummaryItem label={t("fields.expectedQuestionCount")} value={paper.expectedQuestionCount ? String(paper.expectedQuestionCount) : t("unspecified")} />
                <SummaryItem label={t("fields.examBody")} value={[paper.examBody, paper.examination].filter(Boolean).join(" · ") || t("unspecified")} />
                <SummaryItem label={tb("fields.source")} value={source ? tb(`sources.${source}`) : ts("sourceUnconfirmed")} />
                {paper.candidateCategory === "school" || paper.candidateCategory === "private" ? <SummaryItem label={tb("fields.candidateCategory")} value={tb(`categories.${paper.candidateCategory}`)} /> : null}
                {paper.examVersion ? <SummaryItem label={tb("fields.examVersion")} value={paper.examVersion} /> : null}
                <SummaryItem label={t("fields.session")} value={paper.session ? t(`sessions.${paper.session}`) : t("sessionMissing")} />
                {country ? <SummaryItem label={t("fields.country")} value={country} /> : null}
                {paper.paperNumber ? <SummaryItem label={t("fields.paperNumber")} value={paper.paperNumber} /> : null}
              </dl>
            </section>
          )}
          <ExamPaperStructurePanel paper={paper} readOnly={!canModify} />
          {paper.paperType === "objective" ? null : <ExamPaperMarkingSchemePanel
            paperId={paper.id}
            subjectId={paper.subjectId}
            paperType={paper.paperType ?? "mixed"}
            instructions={paper.instructions}
            questionSelectionRule={paper.questionSelectionRule}
            questionSelectionConfig={paper.questionSelectionConfig}
            members={paper.members.map((member) => ({
              questionId: member.questionId,
              sourceNumber: member.sourceNumber,
              marks: member.marks,
              questionType: member.questionType,
            }))}
            readOnly={!canModify}
          />}
          {canModify && paper.status === "draft" && paper.paperType === "objective" && paper.members.length > 1 &&
            <ObjectiveOptions id={paper.id} count={paper.members.length} value={paper.objectiveOptions ?? ""} />}
          {recovering && canModify && paper.members.length > 0 ? (
            <ExamPaperStructureRecoveryPanel
              paperId={paper.id}
              documents={documents}
              members={paper.members.map((member) => ({
                questionId: member.questionId,
                displayOrder: member.displayOrder,
                sourceNumber: member.sourceNumber,
                questionType: member.questionType,
                status: member.questionStatus,
              }))}
            />
          ) : null}
        </>
      ) : (
        <>
          {reconciliation ? <ImportProblemsPanel paperId={paper.id} data={reconciliation} open={memberFilter === "attention"} readOnly={!canEdit || paper.status === "archived"} canPublish={canPublish} /> : null}
          <ExamPaperMembers
            paperId={paper.id}
            members={paper.members}
            candidates={candidates}
            problems={paper.publication.problems}
            memberFilter={memberFilter}
            listReturnQuery={returnQuery}
            addAction={addQuestionsAction}
            saveAction={saveMemberAction}
            moveAction={moveMemberAction}
            removeAction={removeMemberAction}
            marksAction={marksAction}
            readOnly={!canModify}
            questionQuery={questionQuery}
            pageHref={currentHref}
            importHref={canModify ? `${adminRoutes.questionImport}?paper=${paper.id}` : undefined}
            startAdding={adding}
            importProblems={paper.publication.importBlockers?.length ?? 0}
            paperType={paper.paperType ?? "mixed"}
          />
          {paper.paperType === "theory" || paper.paperType === "mixed" || paper.members.some((member) => member.questionType === "theory") ? (
            <ExamPaperAnswersReview
              paperId={paper.id}
              readOnly={!canModify}
              focusQuestionId={reviewQuestionId}
              initialRows={answerReviewRows}
            />
          ) : null}
        </>
      )}
    </div>
  );
}
