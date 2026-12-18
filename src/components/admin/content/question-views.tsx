import { ArrowLeft, FileQuestion, Layers, Plus, SearchX } from "@/components/ui/server-icons";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { QUESTION_ID_SLOT, type QuestionRoutes } from "@/components/admin/content/content-routes";
import { Banner, EmptyPanel, PageHead } from "@/components/admin/content/content-parts";
import { QuestionBankCreateMenu } from "@/components/admin/content/question-bank-create-menu";
import { QuestionBankPaperNav } from "@/components/admin/content/question-bank-paper-nav";
import { QuestionBankFilters } from "@/components/admin/content/question-bank-filters";
import { QuestionBankRowActions } from "@/components/admin/content/question-bank-row-actions";
import { QuestionBatchWorkspace } from "@/components/admin/content/question-batch";
import { QuestionEditor } from "@/components/admin/content/question-editor";
import { nextPaperQueueQuestionId } from "@/lib/content/exam-paper-rules";
import { TheoryAutoGuideForm } from "@/components/admin/theory-marking/theory-auto-guide-form";
import { QuestionPreview } from "@/components/admin/content/question-preview";
import { buildResolveAssetUrl, collectEpsAssetPaths, previewQuestionAssetTexts } from "@/lib/content/eps-assets";
import { signEpsAssetPaths } from "@/lib/content/sign-eps-assets";
import { QuestionDeleteControl } from "@/components/admin/content/question-delete-dialog";
import { QuestionDeletedFlash } from "@/components/admin/content/question-deleted-flash";
import { QuestionStatusControls } from "@/components/admin/content/question-status-controls";
import { Button } from "@/components/ui/button";
import type { TheoryAutoGuideView } from "@/lib/admin/theory-auto-guide";
import { adminRoutes } from "@/lib/constants/routes";
import {
  NO_TOPIC_FILTER,
  QUESTION_PAGE_SIZE,
  draftFromRecord,
  emptyQuestionDraft,
  hasActiveFilters,
  questionCapabilities,
  questionFilterQuery,
  type QuestionBankItem,
  type QuestionBankPage,
  type QuestionBankSummary,
  type QuestionDifficulty,
  type QuestionEditorRecord,
  type QuestionEntryAction,
  type QuestionFilters,
  type QuestionFormState,
  type QuestionKind,
  type QuestionNotice,
  type QuestionState,
  type QuestionStatusState,
  type QuestionSubjectOption,
  type QuestionTopicOption,
} from "@/lib/content/question-rules";
import { paperDisplayName } from "@/lib/content/exam-paper-rules";
import type { QuestionBankPaperTab } from "@/lib/content/question-supabase";
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type SaveAction = (state: QuestionFormState, formData: FormData) => Promise<QuestionFormState>;
type StatusAction = (state: QuestionStatusState, formData: FormData) => Promise<QuestionStatusState>;
type Choices = { subjects: QuestionSubjectOption[]; topics: QuestionTopicOption[] };
type Permissions = { edit: boolean; publish: boolean };
type BankT = Awaited<ReturnType<typeof getTranslations<"admin.questionBank">>>;

function topicLabel(t: BankT, name: string | null) {
  return name ?? t("noTopic");
}

function difficultyLabel(t: BankT, difficulty: QuestionDifficulty | null, reviewed: boolean) {
  if (!difficulty) return t("difficulty.unclassified");
  return reviewed ? t(`difficulty.${difficulty}`) : t("difficulty.unreviewed", { level: t(`difficulty.${difficulty}`) });
}

export async function StatusTag({ status }: { status: QuestionState }) {
  const t = await getTranslations("admin.questionBank.states");
  return (
    <span className={styles.statusTag} data-status={status}>
      {t(status)}
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------ */
/* Bank                                                                                             */
/* ------------------------------------------------------------------------------------------------ */

const BANK_PAPER_TYPES = ["objective", "theory", "mixed", "practical"] as const;

function bankYearOptions() {
  const current = new Date().getFullYear();
  const years: number[] = [];
  for (let year = current; year >= 1990; year -= 1) years.push(year);
  return years;
}

/** Same generated name as the exam paper pages, so a paper without a stored title is never shown as "null". */
function bankPaperTitle(paper: QuestionBankPaperTab, types: (key: (typeof BANK_PAPER_TYPES)[number]) => string, untitled: string) {
  const typeLabel = paper.paperType && (BANK_PAPER_TYPES as readonly string[]).includes(paper.paperType) ? types(paper.paperType as (typeof BANK_PAPER_TYPES)[number]) : null;
  if (paper.subjectName || paper.year || typeLabel) return paperDisplayName({ subjectName: paper.subjectName, year: paper.year, typeLabel });
  return paper.title || untitled;
}

export async function QuestionBankView({
  page,
  choices,
  filters,
  papers,
  summary,
  canEdit,
  canMark = false,
  routes,
}: {
  page: QuestionBankPage | null;
  choices: Choices | null;
  filters: QuestionFilters;
  papers: QuestionBankPaperTab[] | null;
  summary: QuestionBankSummary | null;
  canEdit: boolean;
  canMark?: boolean;
  routes: QuestionRoutes;
}) {
  const t = await getTranslations("admin.questionBank");
  const setupCopy = await getTranslations("admin.theoryMarking.setup");
  const paperTypes = await getTranslations("admin.examPapers.types");
  const format = await getFormatter();
  const from = questionFilterQuery({ ...filters, page: page?.page ?? filters.page });
  const filtered = hasActiveFilters(filters);
  const createParams = {
    subject: filters.subjectId || undefined,
    topic: filters.topicId && filters.topicId !== NO_TOPIC_FILTER ? filters.topicId : undefined,
    from,
  };
  const subject = choices?.subjects.find((row) => row.id === filters.subjectId);
  const actions = canEdit ? (
    <QuestionBankCreateMenu
      importHref={adminRoutes.questionImport}
      batchHref={routes.questionBatch(createParams)}
      objectiveHref={routes.questionNew({ type: "objective", ...createParams })}
      theoryHref={routes.questionNew({ type: "theory", ...createParams })}
    />
  ) : null;

  return (
    <div className={dash.dashboard}>
      <PageHead title={t("title")} subtitle={t("subtitle")} actions={actions} />
      <QuestionDeletedFlash />
      {!canEdit ? <Banner tone="info">{t("viewOnly")}</Banner> : null}

      {summary ? (
        <section className={styles.summaryStrip} aria-label={t("summary.label")}>
          <p className={styles.summaryItem}>
            <strong>{format.number(summary.total)}</strong>
            <span>{t("summary.total", { count: summary.total })}</span>
          </p>
          <p className={styles.summaryItem}>
            <strong>{format.number(summary.draft)}</strong>
            <span>{t("summary.draft", { count: summary.draft })}</span>
          </p>
          <p className={styles.summaryItem}>
            <strong>{format.number(summary.published)}</strong>
            <span>{t("summary.published", { count: summary.published })}</span>
          </p>
          {summary.archived > 0 ? (
            <p className={styles.summaryItem}>
              <strong>{format.number(summary.archived)}</strong>
              <span>{t("summary.archived", { count: summary.archived })}</span>
            </p>
          ) : null}
        </section>
      ) : null}

      {subject ? (
        <p className={styles.subjectChip} role="status">
          {t("filteredSubject", { name: subject.name })}
        </p>
      ) : null}

      {filters.subjectId && papers && papers.length ? (
        <QuestionBankPaperNav
          filters={filters}
          allHref={routes.bank(questionFilterQuery({ ...filters, examPaperId: "", page: 1 }))}
          papers={papers.map((paper) => ({
            id: paper.id,
            title: bankPaperTitle(paper, paperTypes, t("untitledPaper")),
            href: routes.bank(questionFilterQuery({ ...filters, examPaperId: paper.id, page: 1 })),
          }))}
        />
      ) : null}

      {choices ? (
        <QuestionBankFilters
          filters={filters}
          subjects={choices.subjects}
          topics={choices.topics}
          yearOptions={bankYearOptions()}
          papers={
            filters.subjectId && papers && papers.length
              ? papers.map((paper) => ({
                  id: paper.id,
                  title: bankPaperTitle(paper, paperTypes, t("untitledPaper")),
                }))
              : null
          }
          bankBase={routes.bankForm}
          persist={routes.persist}
          clearHref={filtered ? routes.bank() : null}
        />
      ) : null}

      <section className={cn(dash.card, dash.panel)} aria-labelledby="bank-heading">
        <h2 id="bank-heading" className="sr-only">
          {t("resultsHeading")}
        </h2>
        {page === null || choices === null ? (
          <p className={dash.error} role="alert">
            {t("loadError")}
          </p>
        ) : page.total === 0 ? (
          filtered ? (
            <EmptyPanel
              icon={SearchX}
              title={t("noMatchTitle")}
              body={t("noMatchBody")}
              action={
                <Link href={routes.bank()} className={c.buttonSecondary}>
                  {t("filters.clear")}
                </Link>
              }
            />
          ) : (
            <EmptyPanel
              icon={FileQuestion}
              title={t("emptyTitle")}
              body={canEdit ? t("emptyBody") : t("emptyBodyView")}
              action={
                canEdit ? (
                  <Link href={routes.questionNew({ type: "objective" })} className={c.button}>
                    <Plus aria-hidden="true" size={18} />
                    {t("newObjective")}
                  </Link>
                ) : null
              }
            />
          )
        ) : (
          <>
            <p className={styles.resultLine} role="status">
              <span>
                {t("showing", {
                  start: format.number((page.page - 1) * QUESTION_PAGE_SIZE + 1),
                  end: format.number(Math.min(page.page * QUESTION_PAGE_SIZE, page.total)),
                  total: page.total,
                  totalLabel: format.number(page.total),
                })}
              </span>
              <span>{t("sorted")}</span>
            </p>

            <div className={cn(dash.tableWrap, c.desktopOnly, styles.compactTable)}>
              <table className={dash.dataTable}>
                <caption className="sr-only">{t("tableCaption")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className={styles.questionCol}>
                      {t("columns.question")}
                    </th>
                    <th scope="col">{t("columns.subject")}</th>
                    <th scope="col">{t("columns.year")}</th>
                    <th scope="col">{t("columns.type")}</th>
                    <th scope="col">{t("columns.status")}</th>
                    <th scope="col" className={c.actionsCol}>
                      <span className="sr-only">{t("columns.actions")}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {page.items.map((item) => (
                    <tr key={item.id}>
                      <th scope="row">
                        <QuestionPreviewCell item={item} href={routes.question(item.id, from)} />
                      </th>
                      <td className={styles.placeCell}>
                        <span>{item.subjectName}</span>
                        <span className={c.subtle}>{topicLabel(t, item.topicName)}</span>
                      </td>
                      <td>{item.year ? format.number(item.year, { useGrouping: false }) : t("yearMissing")}</td>
                      <td>
                        <span className={c.typeTag}>{item.questionType === "objective" ? t("types.objective") : t("types.theory")}</span>
                      </td>
                      <td>
                        <StatusTag status={item.status} />
                      </td>
                      <td className={c.actionsCol}>
                        <QuestionBankRowActions
                          openHref={routes.question(item.id, from)}
                          openLabel={t(canEdit ? "openEditNamed" : "openViewNamed", { name: item.preview.slice(0, 60) })}
                          autoHref={canMark && item.questionType === "theory" ? `${routes.question(item.id, from)}#automatic-marking` : null}
                          autoLabel={canMark && item.questionType === "theory" ? setupCopy("bankLink") : undefined}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className={cn(c.cards, c.phoneOnly)}>
              {page.items.map((item) => (
                <li key={item.id} className={c.cardItem}>
                  <div className={c.cardTop}>
                    <QuestionPreviewCell item={item} href={routes.question(item.id, from)} />
                  </div>
                  <div className={c.cardMeta}>
                    <StatusTag status={item.status} />
                    <span className={c.typeTag}>{item.questionType === "objective" ? t("types.objective") : t("types.theory")}</span>
                    <span>
                      {item.subjectName}
                      {item.year ? ` · ${format.number(item.year, { useGrouping: false })}` : ""}
                    </span>
                    <Link href={routes.question(item.id, from)} className={c.buttonQuiet}>
                      {t("open")}
                    </Link>
                    {canMark && item.questionType === "theory" ? (
                      <Link href={`${routes.question(item.id, from)}#automatic-marking`} className={c.buttonQuiet} data-testid="question-auto-setup-link">
                        {setupCopy("bankLink")}
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>

            {page.pageCount > 1 ? (
              <nav className={styles.pagination} aria-label={t("pagination")}>
                <span className={styles.pageStatus}>{t("page", { page: format.number(page.page), pageCount: format.number(page.pageCount) })}</span>
                <div className={styles.pageLinks}>
                  <PageLink href={page.page > 1 ? routes.bank(questionFilterQuery(filters, page.page - 1)) : null} label={t("previous")} />
                  <PageLink href={page.page < page.pageCount ? routes.bank(questionFilterQuery(filters, page.page + 1)) : null} label={t("next")} />
                </div>
              </nav>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

function PageLink({ href, label }: { href: string | null; label: string }) {
  return href ? (
    <Link href={href} className={cn(c.buttonSecondary, styles.pageLink)}>
      {label}
    </Link>
  ) : (
    <span className={cn(c.buttonSecondary, styles.pageLink)} aria-disabled="true">
      {label}
    </span>
  );
}

async function QuestionPreviewCell({ item, href }: { item: QuestionBankItem; href: string }) {
  const t = await getTranslations("admin.questionBank");
  const format = await getFormatter();
  const incomplete = item.previewIncomplete || (item.questionType === "theory" && item.totalMarks <= 0);
  return (
    <span className={styles.previewCell}>
      <Link href={href} className={styles.previewLink}>
        {item.preview || t("untitled")}
      </Link>
      <span className={styles.previewMeta}>
        {incomplete ? <span className={styles.incompleteTag}>{t("incompletePreview")}</span> : null}
        {item.questionType === "objective" ? (
          <span>{t("optionCount", { count: item.optionCount })}</span>
        ) : (
          <span>{t("markCount", { count: item.totalMarks, label: format.number(item.totalMarks) })}</span>
        )}
        <span>{difficultyLabel(t, item.difficulty, item.difficultyReviewed)}</span>
      </span>
    </span>
  );
}

/* ------------------------------------------------------------------------------------------------ */
/* Editor pages                                                                                     */
/* ------------------------------------------------------------------------------------------------ */

export async function QuestionNewView({
  type,
  subjectId,
  topicId,
  choices,
  canPublish,
  from,
  routes,
  saveAction,
  entryAction,
}: {
  type: QuestionKind;
  subjectId?: string;
  topicId?: string;
  choices: Choices | null;
  canPublish: boolean;
  from: string;
  routes: QuestionRoutes;
  saveAction: SaveAction;
  entryAction: QuestionEntryAction;
}) {
  const t = await getTranslations("admin.questionBank");
  const subject = choices?.subjects.find((row) => row.id === subjectId);
  const topic = choices?.topics.find((row) => row.id === topicId && row.subjectId === subject?.id);

  return (
    <div className={dash.dashboard}>
      <PageHead
        back={{ href: routes.bank(from), label: t("backToBank") }}
        title={t("newTitle")}
        subtitle={t("newSubtitle")}
        actions={
          <Link href={routes.questionBatch({ subject: subject?.id, topic: topic?.id, from })} className={c.buttonSecondary}>
            <Layers aria-hidden="true" size={18} />
            {t("batch.open")}
          </Link>
        }
      />
      {choices === null ? (
        <p className={dash.error} role="alert">
          {t("loadError")}
        </p>
      ) : choices.subjects.length === 0 ? (
        <section className={dash.card}>
          <EmptyPanel icon={FileQuestion} title={t("noSubjectsTitle")} body={t("noSubjectsBody")} />
        </section>
      ) : (
        <QuestionEditor
          action={saveAction}
          entryAction={entryAction}
          questionHref={routes.question(QUESTION_ID_SLOT, from)}
          initial={emptyQuestionDraft(type, subject?.id ?? "", topic?.id ?? "")}
          status={null}
          canPublish={canPublish}
          subjects={choices.subjects}
          topics={choices.topics}
          cancelHref={routes.bank(from)}
          from={from}
        />
      )}
    </div>
  );
}

export async function QuestionBatchView({
  type,
  subjectId,
  topicId,
  choices,
  canPublish,
  from,
  routes,
  entryAction,
}: {
  type: QuestionKind;
  subjectId?: string;
  topicId?: string;
  choices: Choices | null;
  canPublish: boolean;
  from: string;
  routes: QuestionRoutes;
  entryAction: QuestionEntryAction;
}) {
  const t = await getTranslations("admin.questionBank");
  const subject = choices?.subjects.find((row) => row.id === subjectId);
  const topic = choices?.topics.find((row) => row.id === topicId && row.subjectId === subject?.id);

  return (
    <div className={dash.dashboard}>
      <PageHead back={{ href: routes.bank(from), label: t("backToBank") }} title={t("batch.title")} subtitle={t("batch.subtitle")} />
      {choices === null ? (
        <p className={dash.error} role="alert">
          {t("loadError")}
        </p>
      ) : choices.subjects.length === 0 ? (
        <section className={dash.card}>
          <EmptyPanel icon={FileQuestion} title={t("noSubjectsTitle")} body={t("noSubjectsBody")} />
        </section>
      ) : (
        <QuestionBatchWorkspace
          entryAction={entryAction}
          canPublish={canPublish}
          subjects={choices.subjects}
          topics={choices.topics}
          initialType={type}
          initialSubjectId={subject?.id ?? ""}
          initialTopicId={topic?.id ?? ""}
          cancelHref={routes.bank(from)}
          questionHref={routes.question(QUESTION_ID_SLOT, from)}
        />
      )}
    </div>
  );
}

export async function QuestionDetailView({
  record,
  choices,
  permissions,
  notice,
  from,
  paperReturn = "",
  paperQueue = "",
  routes,
  saveAction,
  statusAction,
  autoGuide = null,
  autoGuideUnavailable = false,
  autoProcessing = null,
  autoSetupHref = null,
  canDelete = false,
}: {
  record: QuestionEditorRecord;
  choices: Choices | null;
  permissions: Permissions;
  canDelete?: boolean;
  notice: QuestionNotice | null;
  from: string;
  paperReturn?: string;
  paperQueue?: string;
  routes: QuestionRoutes;
  saveAction: SaveAction;
  statusAction: StatusAction;
  /** Present when this admin can mark and the guide could be read. */
  autoGuide?: TheoryAutoGuideView | null;
  autoGuideUnavailable?: boolean;
  autoProcessing?: import("@/lib/admin/theory-auto-processing").TheoryAutoProcessingStatus | null;
  autoSetupHref?: string | null;
}) {
  const t = await getTranslations("admin.questionBank");
  const autoCopy = await getTranslations("admin.theoryMarking.autoGuide");
  const setupCopy = await getTranslations("admin.theoryMarking.setup");
  const format = await getFormatter();
  const can = questionCapabilities(record.status, permissions);
  const editing = can.canEditContent && choices !== null;
  const draft = draftFromRecord(record);
  const { publication } = record;
  const publishedDate = (value: string | null, missing: string) =>
    value ? format.dateTime(new Date(value), { dateStyle: "medium", timeStyle: "short" }) : missing;
  const firstPublished = publishedDate(publication.firstPublishedAt, publication.historyKnown ? t("publication.never") : t("publication.notRecorded"));
  const lastPublished = publishedDate(publication.lastPublishedAt, publication.historyKnown ? t("publication.never") : t("publication.notRecorded"));
  const previewPaths = collectEpsAssetPaths(...previewQuestionAssetTexts(draft));
  const resolveAssetUrl = previewPaths.length
    ? buildResolveAssetUrl(await signEpsAssetPaths(previewPaths))
    : undefined;

  const paperWorkflow = Boolean(paperReturn);
  const hasSaveNext = paperWorkflow && Boolean(nextPaperQueueQuestionId(paperQueue, record.id));
  const lockedReason = !permissions.edit
    ? t("viewOnly")
    : record.status === "archived"
      ? t("archivedLocked")
      : record.status === "published" && !permissions.publish
        ? t("publishedLocked")
        : null;

  return (
    <div className={dash.dashboard}>
      <PageHead
        back={{ href: paperReturn || routes.bank(from), label: paperWorkflow ? t("backToPaper") : t("backToBank") }}
        title={editing ? t("editTitle") : t("viewTitle")}
        subtitle={`${record.subjectName} · ${topicLabel(t, record.topicName)}`}
        actions={
          <>
            <StatusTag status={record.status} />
            <QuestionStatusControls
              action={statusAction}
              id={record.id}
              from={from}
              canUnpublish={can.canUnpublish}
              canArchive={can.canArchive}
              canRestore={can.canRestore}
            />
            {canDelete ? (
              <QuestionDeleteControl
                questionId={record.id}
                questionStatus={record.status}
                from={from}
                backHref={paperReturn || routes.bank(from)}
              />
            ) : null}
          </>
        }
      />
      {notice ? (
        <Banner tone="success">
          {t(`notices.${notice}`)}{" "}
          <Button href={routes.bank(from)} variant="secondary" className="ml-3">
            <ArrowLeft aria-hidden="true" size={15} />
            {t("backToBankAction")}
          </Button>
        </Banner>
      ) : null}
      {lockedReason ? <Banner tone="info">{lockedReason}</Banner> : null}

      {editing ? (
        <QuestionEditor
          key={`${record.id}:${record.updatedAt}:${record.status}`}
          action={saveAction}
          initial={draft}
          status={record.status}
          canPublish={can.canPublish}
          subjects={choices.subjects}
          topics={choices.topics}
          cancelHref={paperReturn || routes.bank(from)}
          from={from}
          paperReturn={paperReturn}
          paperQueue={paperQueue}
          saveAndNext={hasSaveNext}
          unreviewedDifficulty={record.difficulty && !record.difficultyReviewed ? record.difficulty : ""}
        />
      ) : null}
      {editing ? (
        <p className={styles.previewNote} data-testid="publication-dates">
          {t("publication.firstPublished")}: {firstPublished}. {t("publication.lastPublished")}: {lastPublished}.
        </p>
      ) : (
        <div className={c.split}>
          <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="q-view-preview">
            <h2 id="q-view-preview" className={dash.sectionTitle}>
              {t("editor.previewTitle")}
            </h2>
            <QuestionPreview question={draft} subjectName={record.subjectName} topicName={topicLabel(t, record.topicName)} showAnswers resolveAssetUrl={resolveAssetUrl} />
          </section>
          <section className={cn(dash.card, dash.panel)} aria-labelledby="q-view-details">
            <h2 id="q-view-details" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("detailsTitle")}
            </h2>
            <dl className={c.details}>
              <Detail label={t("editor.labels.subjectId")} value={record.subjectName} />
              <Detail label={t("editor.labels.topicId")} value={topicLabel(t, record.topicName)} />
              <Detail label={t("editor.labels.questionType")} value={record.questionType === "objective" ? t("types.objective") : t("types.theory")} />
              <Detail label={t("editor.labels.difficulty")} value={difficultyLabel(t, record.difficulty, record.difficultyReviewed)} />
              <Detail label={t("editor.labels.year")} value={record.year ? format.number(record.year, { useGrouping: false }) : t("none")} />
              <Detail label={t("editor.labels.source")} value={record.source || t("none")} />
              <Detail label={t("version")} value={format.number(record.version)} />
              <Detail label={t("columns.updated")} value={format.dateTime(new Date(record.updatedAt), { dateStyle: "medium", timeStyle: "short" })} />
              <Detail label={t("publication.firstPublished")} value={firstPublished} />
              <Detail label={t("publication.lastPublished")} value={lastPublished} />
            </dl>
          </section>
        </div>
      )}
      {record.questionType === "theory" ? (
        <section className={cn(dash.card, dash.panel, styles.sectionCard)} id="automatic-marking" aria-labelledby="automatic-marking-heading" data-testid="question-auto-marking">
          <h2 id="automatic-marking-heading" className={dash.sectionTitle}>{autoCopy("sectionTitle")}</h2>
          <p className={styles.previewNote}>{setupCopy("questionEditorLede")}</p>
          {autoSetupHref ? (
            <p className={styles.previewNote}>
              <a href={autoSetupHref}>{setupCopy("fromQuestionList")}</a>
            </p>
          ) : null}
          {autoGuide ? <TheoryAutoGuideForm initial={autoGuide} processing={autoProcessing} /> : null}
          {autoGuideUnavailable ? <p className={styles.previewNote} role="status">{autoCopy("unavailable")}</p> : null}
          {!autoGuide && !autoGuideUnavailable ? <p className={styles.previewNote} role="status">{setupCopy("markPermissionNeeded")}</p> : null}
        </section>
      ) : null}
    </div>
  );
}

export async function QuestionLoadError({ routes, from }: { routes: QuestionRoutes; from: string }) {
  const t = await getTranslations("admin.questionBank");
  return (
    <div className={dash.dashboard}>
      <PageHead back={{ href: routes.bank(from), label: t("backToBank") }} title={t("loadErrorTitle")} />
      <p className={dash.error} role="alert">
        {t("loadError")}
      </p>
    </div>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className={c.detailRow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
