import { ChevronDown, FileText, PencilLine, Plus } from "lucide-react";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { AdminSelectField } from "@/components/admin/content/admin-select";
import { BackToPapers, ExamPaperForm, ExamPaperHeader } from "@/components/admin/content/exam-paper-form";
import { ExamPaperAnswersReview } from "@/components/admin/content/exam-paper-answers-review";
import { ExamPaperMarkingSchemePanel } from "@/components/admin/content/exam-paper-marking-scheme";
import { ExamPaperMembers } from "@/components/admin/content/exam-paper-members";
import { Banner, EmptyPanel, PageHead } from "@/components/admin/content/content-parts";
import { ExamPaperListActions } from "@/components/admin/content/exam-paper-list-actions";
import { Button } from "@/components/ui/button";
import { displayCountryName } from "@/i18n/display";
import { adminRoutes } from "@/lib/constants/routes";
import {
  EXAM_PAPER_FORM_TYPES,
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
import type { AdminSubjectRow } from "@/lib/content/manage-rules";
import common from "@/components/admin/content/admin-content.module.css";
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
  canEdit,
  canChangeStatus = canEdit,
  notice,
  paperHref,
  newHref = `${adminRoutes.examPapers}/new`,
  statusAction,
  deleteAction,
}: {
  papers: ExamPaperListItem[] | null;
  subjects: AdminSubjectRow[] | null;
  filters: ExamPaperFilters;
  canEdit: boolean;
  canChangeStatus?: boolean;
  notice?: ExamPaperNotice;
  paperHref?: (id: string) => string;
  newHref?: string;
  statusAction?: StatusAction;
  deleteAction?: DeleteAction;
}) {
  const t = await getTranslations("admin.examPapers");
  const moreFiltersOpen = Boolean(filters.type);
  const archivedView = filters.view === "archived";
  const activeHref = withQuery(adminRoutes.examPapers, {
    q: filters.q || null,
    subject: filters.subjectId || null,
    type: filters.type || null,
    status: filters.status === "draft" || filters.status === "published" ? filters.status : null,
    view: null,
  });
  const archivedHref = withQuery(adminRoutes.examPapers, {
    q: filters.q || null,
    subject: filters.subjectId || null,
    type: filters.type || null,
    status: null,
    view: "archived",
  });
  return (
    <div className={`${dash.dashboard} ${styles.page}`}>
      <PageHead
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          <div className={styles.headControls} data-testid="exam-paper-list-views">
            <nav className={styles.viewToggle} aria-label={t("listViews")}>
              <Link
                href={activeHref}
                className={styles.viewToggleBtn}
                data-active={archivedView ? undefined : true}
                aria-current={archivedView ? undefined : "page"}
              >
                {t("showActivePapers")}
              </Link>
              <Link
                href={archivedHref}
                className={styles.viewToggleBtn}
                data-active={archivedView ? true : undefined}
                aria-current={archivedView ? "page" : undefined}
              >
                {t("showArchivedPapers")}
              </Link>
            </nav>
            {canEdit ? (
              <Button href={newHref}>
                <Plus aria-hidden="true" size={16} /> {t("newPaper")}
              </Button>
            ) : null}
          </div>
        }
      />
      {notice === "deleted" ? <Banner tone="success">{t("notices.deleted")}</Banner> : null}
      <form className={styles.filters} role="search">
        {archivedView ? <input type="hidden" name="view" value="archived" /> : null}
        <label>
          <span className={common.label}>{t("search")}</span>
          <input name="q" className={common.input} defaultValue={filters.q} placeholder={t("searchPlaceholder")} />
        </label>
        <label>
          <span id="paper-subject-label" className={common.label}>{t("fields.subject")}</span>
          <AdminSelectField id="paper-subject" labelId="paper-subject-label" name="subject" defaultValue={filters.subjectId} options={[
            { value: "", label: t("allSubjects") },
            ...(subjects ?? []).map((subject) => ({ value: subject.id, label: subject.name })),
          ]} />
        </label>
        {!archivedView ? (
          <label>
            <span id="paper-status-label" className={common.label}>{t("status")}</span>
            <AdminSelectField id="paper-status" labelId="paper-status-label" name="status" defaultValue={filters.status === "archived" ? "" : filters.status} options={[
              { value: "", label: t("allStatuses") },
              ...(["draft", "published"] as const).map((value) => ({ value, label: t(`statuses.${value}`) })),
            ]} />
          </label>
        ) : null}
        <Button type="submit" variant="secondary">{t("filter")}</Button>
        <details className={styles.moreFilters} {...(moreFiltersOpen ? { open: true } : {})}>
          <summary>{t("moreFilters")} <ChevronDown aria-hidden="true" size={15} /></summary>
          <label>
            <span id="paper-type-label" className={common.label}>{t("fields.paperType")}</span>
            <AdminSelectField id="paper-type" labelId="paper-type-label" name="type" defaultValue={filters.type} options={[
              { value: "", label: t("allTypes") },
              ...EXAM_PAPER_FORM_TYPES.map((value) => ({ value, label: t(`types.${value}`) })),
              ...(filters.type === "practical" ? [{ value: "practical", label: t("types.practical") }] : []),
            ]} />
          </label>
        </details>
      </form>
      {!papers || !subjects ? (
        <Banner tone="error">{t("loadError")}</Banner>
      ) : papers.length ? (
        <div className={styles.list}>
          {papers.map((paper) => {
            const name = paperName(paper, paper.paperType ? t(`types.${paper.paperType}`) : null);
            const from = examPaperFilterQuery(filters);
            const href = paperHref ? paperHref(paper.id) : `${adminRoutes.examPapers}/${paper.id}${from ? `?from=${encodeURIComponent(from)}` : ""}`;
            const updatedAt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(paper.updatedAt));
            const detailBits = [
              paper.subjectName,
              paper.year != null ? String(paper.year) : null,
              paper.session ? t(`sessions.${paper.session}`) : null,
              paper.paperNumber ? `#${paper.paperNumber}` : null,
              t("questionCount", { count: paper.readiness.memberCount }),
              t("updatedAt", { date: updatedAt }),
            ].filter(Boolean);
            const canDeleteEmptyDraft =
              canChangeStatus &&
              paper.status === "draft" &&
              paper.readiness.deleteBlocker === null &&
              paper.readiness.memberCount === 0;
            return (
              <article key={paper.id} className={styles.paper} data-testid="exam-paper-list-row">
                <div className={styles.paperMain}>
                  <Link className={styles.paperTitle} href={href}>{name}</Link>
                  <p className={styles.meta}>{detailBits.join(" · ")}</p>
                </div>
                <span className={styles.chip}>{t(`statuses.${paper.status}`)}</span>
                <div className={styles.paperActions}>
                  <Button href={href} variant="secondary">{t("view")}</Button>
                  <ExamPaperListActions
                    paperId={paper.id}
                    status={paper.status}
                    href={href}
                    canEdit={canChangeStatus}
                    canDelete={canDeleteEmptyDraft}
                    filterQuery={from}
                    statusAction={statusAction}
                    deleteAction={deleteAction}
                  />
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <EmptyPanel
          icon={FileText}
          title={archivedView ? t("emptyArchivedTitle") : t("emptyTitle")}
          body={archivedView ? t("emptyArchivedBody") : t("emptyBody")}
          action={!archivedView && canEdit ? <Button href={newHref}><Plus aria-hidden="true" size={16} /> {t("newPaper")}</Button> : undefined}
        />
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

function selectionSummary(paper: ExamPaperRecord, translate: (key: string, values?: Record<string, string | number>) => string, locale: string) {
  const total = paper.members.length;
  const config = paper.questionSelectionConfig;
  const issues = paper.questionSelectionRule
    ? paper.readiness.issues.some((issue) => issue.startsWith("selection_") || issue === "unsupported_selection_rule")
    : false;
  if (!paper.questionSelectionRule) return translate("selectionRules.unset");
  if (issues) return translate("rulePreview.invalid");
  if (paper.questionSelectionRule === "answer_all") return translate("rulePreview.all", { total });
  if (paper.questionSelectionRule === "answer_any") return translate("rulePreview.any", { count: config?.count ?? 0, total });
  const ids = config?.requiredQuestionIds ?? [];
  const numbers = paper.members.filter((member) => ids.includes(member.questionId)).map((member) => String(member.sourceNumber ?? "?"));
  const list = numbers.length ? new Intl.ListFormat(locale, { type: "conjunction" }).format(numbers) : "";
  return translate(numbers.length > 1 ? "rulePreview.requiredMany" : "rulePreview.requiredOne", {
    numbers: list,
    additional: config?.additionalCount ?? 0,
  });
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
  answerReviewRows?: import("@/lib/content/paper-answers-review").PaperAnswerReviewRow[] | null;
}) {
  const t = await getTranslations("admin.examPapers");
  const locale = await getLocale();
  const currentHref = pageHref ?? `${adminRoutes.examPapers}/${paper.id}${returnQuery ? `?from=${encodeURIComponent(returnQuery)}` : ""}`;
  const canModify = canEdit && paper.status !== "archived" && (paper.status !== "published" || canPublish);
  const typeLabel = paper.paperType ? t(`types.${paper.paperType}`) : null;
  const name = paperName(paper, typeLabel);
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
      <nav className={styles.tabs} aria-label={t("sectionsLabel")}>
        <Link href={withQuery(currentHref, { tab: "questions", edit: null, add: null, memberFilter: null, show: null })} aria-current={tab === "questions" ? "page" : undefined}>
          {t("questionsTab")} <span className={styles.tabCount}>{paper.readiness.memberCount}</span>
        </Link>
        <Link href={withQuery(currentHref, { tab: "details", edit: null, add: null, memberFilter: null, show: null })} aria-current={tab === "details" ? "page" : undefined}>{t("detailsTab")}</Link>
      </nav>
      {tab === "details" ? (
        <>
          {editing && canModify ? (
            <section className={styles.panel} aria-labelledby="paper-details-title">
              <div className={styles.panelHead}>
                <h2 id="paper-details-title">{t("editDetails")}</h2>
              </div>
              <ExamPaperForm action={saveAction} paper={draftFromExamPaper(paper)} questions={paper.members.map((member) => ({ questionId: member.questionId, sourceNumber: member.sourceNumber }))} subjects={subjects} cancelHref={withQuery(currentHref, { tab: "details", edit: null })} returnQuery={returnQuery} editing />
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
                {paper.paperType === "theory" ? (
                  <SummaryItem
                    label={t("fields.questionSelectionRule")}
                    value={selectionSummary(paper, (key, values) => t(key as "selectionRules.unset", values as never), locale)}
                  />
                ) : null}
                {paper.session ? <SummaryItem label={t("fields.session")} value={t(`sessions.${paper.session}`)} /> : null}
                {country ? <SummaryItem label={t("fields.country")} value={country} /> : null}
                {paper.paperNumber ? <SummaryItem label={t("fields.paperNumber")} value={paper.paperNumber} /> : null}
                {paper.instructions ? <SummaryItem label={t("fields.instructions")} value={paper.instructions} wide /> : null}
              </dl>
            </section>
          )}
          <ExamPaperMarkingSchemePanel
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
            aiTheoryMarking={paper.aiTheoryMarking}
          />
        </>
      ) : (
        <>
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
