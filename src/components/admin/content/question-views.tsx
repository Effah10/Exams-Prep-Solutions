import { FileQuestion, Layers, Plus, SearchX } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { QUESTION_ID_SLOT, type QuestionRoutes } from "@/components/admin/content/content-routes";
import { Banner, EmptyPanel, PageHead } from "@/components/admin/content/content-parts";
import { QuestionBankFilters } from "@/components/admin/content/question-bank-filters";
import { QuestionBatchWorkspace } from "@/components/admin/content/question-batch";
import { QuestionEditor } from "@/components/admin/content/question-editor";
import { QuestionPreview } from "@/components/admin/content/question-preview";
import { QuestionStatusControls } from "@/components/admin/content/question-status-controls";
import {
  QUESTION_PAGE_SIZE,
  draftFromRecord,
  emptyQuestionDraft,
  hasActiveFilters,
  questionCapabilities,
  questionFilterQuery,
  type QuestionBankItem,
  type QuestionBankPage,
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
import { cn } from "@/utils/cn";
import c from "@/components/admin/content/admin-content.module.css";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/question-bank.module.css";

type SaveAction = (state: QuestionFormState, formData: FormData) => Promise<QuestionFormState>;
type StatusAction = (state: QuestionStatusState, formData: FormData) => Promise<QuestionStatusState>;
type Choices = { subjects: QuestionSubjectOption[]; topics: QuestionTopicOption[] };
type Permissions = { edit: boolean; publish: boolean };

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

export async function QuestionBankView({
  page,
  choices,
  filters,
  canEdit,
  routes,
}: {
  page: QuestionBankPage | null;
  choices: Choices | null;
  filters: QuestionFilters;
  canEdit: boolean;
  routes: QuestionRoutes;
}) {
  const t = await getTranslations("admin.questionBank");
  const format = await getFormatter();
  const from = questionFilterQuery({ ...filters, page: page?.page ?? filters.page });
  const filtered = hasActiveFilters(filters);
  const createParams = { subject: filters.subjectId || undefined, topic: filters.topicId || undefined, from };
  const actions = canEdit ? (
    <>
      <Link href={routes.questionBatch(createParams)} className={c.buttonSecondary}>
        <Layers aria-hidden="true" size={18} />
        {t("batch.open")}
      </Link>
      <Link href={routes.questionNew({ type: "theory", ...createParams })} className={c.buttonSecondary}>
        <Plus aria-hidden="true" size={18} />
        {t("newTheory")}
      </Link>
      <Link href={routes.questionNew({ type: "objective", ...createParams })} className={c.button}>
        <Plus aria-hidden="true" size={18} />
        {t("newObjective")}
      </Link>
    </>
  ) : null;

  return (
    <div className={dash.dashboard}>
      <PageHead title={t("title")} subtitle={t("subtitle")} actions={actions} />
      {!canEdit ? <Banner tone="info">{t("viewOnly")}</Banner> : null}

      {choices ? (
        <QuestionBankFilters
          filters={filters}
          subjects={choices.subjects}
          topics={choices.topics}
          action={routes.bankForm}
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

            <div className={cn(dash.tableWrap, c.desktopOnly)}>
              <table className={dash.dataTable}>
                <caption className="sr-only">{t("tableCaption")}</caption>
                <thead>
                  <tr>
                    <th scope="col" className={styles.questionCol}>
                      {t("columns.question")}
                    </th>
                    <th scope="col">{t("columns.place")}</th>
                    <th scope="col">{t("columns.type")}</th>
                    <th scope="col">{t("columns.status")}</th>
                    <th scope="col">{t("columns.updated")}</th>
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
                        <span className={c.subtle}>{item.topicName}</span>
                      </td>
                      <td>
                        <span className={c.typeTag}>{item.questionType === "objective" ? t("types.objective") : t("types.theory")}</span>
                      </td>
                      <td>
                        <StatusTag status={item.status} />
                      </td>
                      <td className={dash.dateCell}>{format.dateTime(new Date(item.updatedAt), { dateStyle: "medium" })}</td>
                      <td className={c.actionsCol}>
                        <Link
                          href={routes.question(item.id, from)}
                          className={c.buttonQuiet}
                          aria-label={t(canEdit ? "openEditNamed" : "openViewNamed", { name: item.preview.slice(0, 60) })}
                        >
                          {canEdit ? t("open") : t("view")}
                        </Link>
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
                      {item.subjectName} · {item.topicName}
                    </span>
                    <span>{format.dateTime(new Date(item.updatedAt), { dateStyle: "medium" })}</span>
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
  return (
    <span className={styles.previewCell}>
      <Link href={href} className={styles.previewLink}>
        {item.preview || t("untitled")}
      </Link>
      <span className={styles.previewMeta}>
        {item.questionType === "objective" ? (
          <span>{t("optionCount", { count: item.optionCount })}</span>
        ) : (
          <span>{t("markCount", { count: item.totalMarks, label: format.number(item.totalMarks) })}</span>
        )}
        <span>{t(`difficulty.${item.difficulty}`)}</span>
        {item.year ? <span>{format.number(item.year, { useGrouping: false })}</span> : null}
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
      ) : choices.topics.length === 0 ? (
        <section className={dash.card}>
          <EmptyPanel icon={FileQuestion} title={t("noTopicsTitle")} body={t("noTopicsBody")} />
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
      ) : choices.topics.length === 0 ? (
        <section className={dash.card}>
          <EmptyPanel icon={FileQuestion} title={t("noTopicsTitle")} body={t("noTopicsBody")} />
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
  routes,
  saveAction,
  statusAction,
}: {
  record: QuestionEditorRecord;
  choices: Choices | null;
  permissions: Permissions;
  notice: QuestionNotice | null;
  from: string;
  routes: QuestionRoutes;
  saveAction: SaveAction;
  statusAction: StatusAction;
}) {
  const t = await getTranslations("admin.questionBank");
  const format = await getFormatter();
  const can = questionCapabilities(record.status, permissions);
  const editing = can.canEditContent && choices !== null;
  const draft = draftFromRecord(record);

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
        back={{ href: routes.bank(from), label: t("backToBank") }}
        title={editing ? t("editTitle") : t("viewTitle")}
        subtitle={`${record.subjectName} · ${record.topicName}`}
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
          </>
        }
      />
      {notice ? <Banner tone="success">{t(`notices.${notice}`)}</Banner> : null}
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
          cancelHref={routes.bank(from)}
          from={from}
        />
      ) : (
        <div className={c.split}>
          <section className={cn(dash.card, dash.panel, styles.sectionCard)} aria-labelledby="q-view-preview">
            <h2 id="q-view-preview" className={dash.sectionTitle}>
              {t("editor.previewTitle")}
            </h2>
            <QuestionPreview question={draft} subjectName={record.subjectName} topicName={record.topicName} showAnswers />
          </section>
          <section className={cn(dash.card, dash.panel)} aria-labelledby="q-view-details">
            <h2 id="q-view-details" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("detailsTitle")}
            </h2>
            <dl className={c.details}>
              <Detail label={t("editor.labels.subjectId")} value={record.subjectName} />
              <Detail label={t("editor.labels.topicId")} value={record.topicName} />
              <Detail label={t("editor.labels.questionType")} value={record.questionType === "objective" ? t("types.objective") : t("types.theory")} />
              <Detail label={t("editor.labels.difficulty")} value={t(`difficulty.${record.difficulty}`)} />
              <Detail label={t("editor.labels.year")} value={record.year ? format.number(record.year, { useGrouping: false }) : t("none")} />
              <Detail label={t("editor.labels.source")} value={record.source || t("none")} />
              <Detail label={t("version")} value={format.number(record.version)} />
              <Detail label={t("columns.updated")} value={format.dateTime(new Date(record.updatedAt), { dateStyle: "medium", timeStyle: "short" })} />
            </dl>
          </section>
        </div>
      )}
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
