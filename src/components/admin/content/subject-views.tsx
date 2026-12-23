import { BookOpen, FileQuestion, ListTree, NotebookTabs, Plus, Search, SearchX, Settings2 } from "@/components/ui/server-icons";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import type { ContentRoutes } from "@/components/admin/content/content-routes";
import { ActiveState, Banner, EmptyPanel, PageHead, PersistFields } from "@/components/admin/content/content-parts";
import { AdminSelectField } from "@/components/admin/content/admin-select";
import { StatusToggle } from "@/components/admin/content/status-toggle";
import { SubjectForm } from "@/components/admin/content/subject-form";
import { adminRoutes } from "@/lib/constants/routes";
import { questionFilterQuery } from "@/lib/content/question-rules";
import { examPaperFilterQuery } from "@/lib/content/exam-paper-rules";
import {
  catalogueEntry,
  type AdminSubjectRow,
  type CatalogueOption,
  type ManageFormState,
  type ManageNotice,
  type ManageStatusState,
  type SubjectFilters,
} from "@/lib/content/manage-rules";
import { cn } from "@/utils/cn";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/admin-content.module.css";

type FormAction = (state: ManageFormState, formData: FormData) => Promise<ManageFormState>;
type StatusAction = (state: ManageStatusState, formData: FormData) => Promise<ManageStatusState>;
type Translate = Awaited<ReturnType<typeof getTranslations<"admin.manage">>>;

export async function SubjectsListView({
  rows,
  filtered,
  filters,
  canEdit,
  canAdd,
  routes,
  statusAction,
}: {
  rows: AdminSubjectRow[] | null;
  filtered: AdminSubjectRow[];
  filters: SubjectFilters;
  canEdit: boolean;
  canAdd: boolean;
  routes: ContentRoutes;
  statusAction: StatusAction;
}) {
  const t = await getTranslations("admin.manage");
  const format = await getFormatter();
  const hasFilters = Boolean(filters.q) || filters.status !== "all";
  const addLink = (
    <Link href={routes.subjectNew} className={styles.button}>
      <Plus aria-hidden="true" size={18} />
      {t("subjects.add")}
    </Link>
  );

  return (
    <div className={dash.dashboard}>
      <PageHead title={t("subjects.title")} subtitle={t("subjects.subtitle")} actions={canEdit && canAdd ? addLink : null} />
      {!canEdit ? <Banner tone="info">{t("common.viewOnly")}</Banner> : null}

      {rows === null ? (
        <p className={dash.error} role="alert">
          {t("common.loadError")}
        </p>
      ) : rows.length === 0 ? (
        <section className={dash.card}>
          <EmptyPanel
            icon={BookOpen}
            title={t("subjects.emptyTitle")}
            body={canEdit ? t("subjects.emptyBody") : t("subjects.emptyBodyView")}
            action={canEdit && canAdd ? addLink : null}
          />
        </section>
      ) : (
        <>
          <form method="get" action={routes.subjectsForm} className={cn(dash.card, styles.filters)} role="search">
            <PersistFields values={routes.persist} />
            <div>
              <label htmlFor="subject-search" className={styles.label}>
                {t("subjects.searchLabel")}
              </label>
              <div className={styles.searchWrap}>
                <Search aria-hidden="true" size={16} className={styles.searchIcon} />
                <input
                  id="subject-search"
                  name="q"
                  type="search"
                  className={styles.input}
                  defaultValue={filters.q}
                  placeholder={t("subjects.searchPlaceholder")}
                  maxLength={80}
                />
              </div>
            </div>
            <div>
              <label id="subject-status-label" htmlFor="subject-status" className={styles.label}>
                {t("subjects.statusLabel")}
              </label>
              <AdminSelectField
                id="subject-status"
                labelId="subject-status-label"
                name="status"
                allValue="all"
                defaultValue={filters.status}
                options={[
                  { value: "all", label: t("subjects.statusAll") },
                  { value: "active", label: t("common.active"), tone: "green" },
                  { value: "inactive", label: t("common.inactive"), tone: "muted" },
                ]}
              />
            </div>
            <div className={styles.filterButtons}>
              <button type="submit" className={styles.buttonSecondary}>
                {t("subjects.apply")}
              </button>
              {hasFilters ? (
                <Link href={routes.subjects} className={styles.buttonSecondary}>
                  {t("subjects.clear")}
                </Link>
              ) : null}
            </div>
          </form>

          <section className={cn(dash.card, dash.panel)} aria-labelledby="subjects-heading">
            <div className={dash.panelHead}>
              <div>
                <h2 id="subjects-heading" className={dash.sectionTitle}>
                  {t("subjects.listTitle")}
                </h2>
                <p className={dash.panelDescription} aria-live="polite">
                  {hasFilters
                    ? t("subjects.resultCountFiltered", { count: filtered.length, total: rows.length })
                    : t("subjects.resultCount", { count: rows.length })}
                </p>
              </div>
            </div>

            {filtered.length === 0 ? (
              <EmptyPanel
                icon={SearchX}
                headingLevel={3}
                title={t("subjects.noMatchesTitle")}
                body={t("subjects.noMatchesBody")}
                action={
                  <Link href={routes.subjects} className={styles.buttonSecondary}>
                    {t("subjects.clear")}
                  </Link>
                }
              />
            ) : (
              <>
                <div className={cn(dash.tableWrap, styles.desktopOnly)}>
                  <table className={dash.dataTable}>
                    <caption className="sr-only">{t("subjects.tableCaption")}</caption>
                    <thead>
                      <tr>
                        <th scope="col">{t("subjects.columns.subject")}</th>
                        <th scope="col">{t("subjects.columns.type")}</th>
                        <th scope="col" className={dash.num}>
                          {t("subjects.columns.topics")}
                        </th>
                        <th scope="col" className={dash.num}>
                          {t("subjects.columns.published")}
                        </th>
                        <th scope="col" className={dash.num}>
                          {t("subjects.columns.drafts")}
                        </th>
                        <th scope="col">{t("subjects.columns.status")}</th>
                        <th scope="col" className={styles.actionsCol}>
                          <span className="sr-only">{t("subjects.columns.actions")}</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filtered.map((row) => (
                        <tr key={row.id}>
                          <th scope="row">
                            <Link href={routes.subject(row.id)} className={styles.nameLink}>
                              {row.name}
                            </Link>
                          </th>
                          <td>
                            <span className={styles.typeTag}>{row.isCore ? t("common.core") : t("common.elective")}</span>
                          </td>
                          <td className={dash.num}>
                            <Link href={routes.topics(row.id)} className={styles.nameLink} aria-label={t("subjects.topicsLink", { count: row.topicCount, name: row.name })}>
                              {format.number(row.topicCount)}
                            </Link>
                          </td>
                          <td className={dash.num}>{format.number(row.publishedCount)}</td>
                          <td className={dash.num}>{format.number(row.draftCount)}</td>
                          <td>
                            <ActiveState active={row.isActive} label={row.isActive ? t("common.active") : t("common.inactive")} />
                          </td>
                          <td className={styles.actionsCol}>
                            <SubjectRowActions row={row} canEdit={canEdit} routes={routes} statusAction={statusAction} t={t} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className={cn(styles.cards, styles.phoneOnly)}>
                  {filtered.map((row) => (
                    <li key={row.id} className={styles.cardItem}>
                      <div className={styles.cardTop}>
                        <Link href={routes.subject(row.id)} className={styles.nameLink}>
                          {row.name}
                        </Link>
                        <ActiveState active={row.isActive} label={row.isActive ? t("common.active") : t("common.inactive")} />
                      </div>
                      <div className={styles.cardMeta}>
                        <span>{row.isCore ? t("common.core") : t("common.elective")}</span>
                        <span>{t("subjects.topicCount", { count: row.topicCount })}</span>
                        <span>{t("subjects.publishedCount", { count: row.publishedCount })}</span>
                        <span>{t("subjects.draftCount", { count: row.draftCount })}</span>
                      </div>
                      <div className={styles.cardActions}>
                        <Link href={routes.topics(row.id)} className={styles.buttonQuiet}>
                          {t("subjects.viewTopics")}
                        </Link>
                        <SubjectRowActions row={row} canEdit={canEdit} routes={routes} statusAction={statusAction} t={t} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function SubjectRowActions({
  row,
  canEdit,
  routes,
  statusAction,
  t,
}: {
  row: AdminSubjectRow;
  canEdit: boolean;
  routes: ContentRoutes;
  statusAction: StatusAction;
  t: Translate;
}) {
  return (
    <div className={styles.rowActions}>
      <Link
        href={routes.subject(row.id)}
        className={styles.buttonQuiet}
        aria-label={t(canEdit ? "common.editNamed" : "common.viewNamed", { name: row.name })}
      >
        {canEdit ? t("common.edit") : t("common.view")}
      </Link>
      {canEdit ? <StatusToggle action={statusAction} id={row.id} active={row.isActive} name={row.name} /> : null}
    </div>
  );
}

export async function SubjectDetailView({
  subject,
  canEdit,
  notice,
  routes,
  updateAction,
}: {
  subject: AdminSubjectRow;
  canEdit: boolean;
  notice: ManageNotice | null;
  routes: ContentRoutes;
  updateAction: FormAction;
}) {
  const t = await getTranslations("admin.manage");
  const format = await getFormatter();
  const catalogue = catalogueEntry(subject.slug);

  return (
    <div className={dash.dashboard}>
      <PageHead
        back={{ href: routes.subjects, label: t("subjectDetail.allSubjects") }}
        title={subject.name}
        subtitle={canEdit ? t("subjectDetail.subtitleEdit") : t("subjectDetail.subtitleView")}
      />
      {notice ? <Banner tone="success">{t(`notices.${notice}`)}</Banner> : null}
      {!canEdit ? <Banner tone="info">{t("common.viewOnly")}</Banner> : null}

      <nav className={styles.subjectHub} aria-label={t("subjectDetail.hubLabel")}>
        <Link href={`${adminRoutes.questions}?${questionFilterQuery({ q: "", subjectId: subject.id, topicId: "", examPaperId: "", year: "", type: "", status: "", page: 1 })}`} className={styles.hubLink}>
          <FileQuestion aria-hidden="true" size={17} /> {t("subjectDetail.hubQuestions")}
        </Link>
        <Link href={`${adminRoutes.examPapers}?${examPaperFilterQuery({ q: "", subjectId: subject.id, year: "", status: "", type: "", session: "", view: "active", page: 1, pageSize: 10 })}`} className={styles.hubLink}>
          <NotebookTabs aria-hidden="true" size={17} /> {t("subjectDetail.hubPapers")}
        </Link>
        <Link href={routes.topics(subject.id)} className={styles.hubLink}>
          <ListTree aria-hidden="true" size={17} /> {t("subjectDetail.hubTopics")}
        </Link>
        <a href="#subject-settings" className={styles.hubLink}>
          <Settings2 aria-hidden="true" size={17} /> {t("subjectDetail.hubSettings")}
        </a>
      </nav>

      <div className={styles.split} id="subject-settings">
        {canEdit ? (
          <section className={cn(dash.card, dash.panel)} aria-labelledby="subject-form-heading">
            <h2 id="subject-form-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("subjectDetail.formTitle")}
            </h2>
            <SubjectForm
              action={updateAction}
              cancelHref={routes.subjects}
              subject={{
                id: subject.id,
                name: subject.name,
                description: subject.description,
                displayOrder: subject.displayOrder,
                isActive: subject.isActive,
              }}
            />
          </section>
        ) : (
          <section className={cn(dash.card, dash.panel)} aria-labelledby="subject-about-heading">
            <h2 id="subject-about-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("subjectDetail.aboutTitle")}
            </h2>
            <dl className={styles.details}>
              <div className={styles.detailRow}>
                <dt>{t("subjectForm.name")}</dt>
                <dd>{subject.name}</dd>
              </div>
              <div className={styles.detailRow}>
                <dt>{t("subjectForm.description")}</dt>
                <dd>{subject.description || t("subjectDetail.noDescription")}</dd>
              </div>
              <div className={styles.detailRow}>
                <dt>{t("subjectForm.order")}</dt>
                <dd>{format.number(subject.displayOrder)}</dd>
              </div>
            </dl>
          </section>
        )}

        <section className={cn(dash.card, dash.panel)} aria-labelledby="subject-details-heading">
          <h2 id="subject-details-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
            {t("subjectDetail.detailsTitle")}
          </h2>
          <dl className={styles.details}>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.status")}</dt>
              <dd>
                <ActiveState active={subject.isActive} label={subject.isActive ? t("common.active") : t("common.inactive")} />
              </dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.type")}</dt>
              <dd>{subject.isCore ? t("common.core") : t("common.elective")}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjectDetail.catalogue")}</dt>
              <dd>{catalogue ? catalogue.name : t("subjectDetail.notInCatalogue")}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjectDetail.slug")}</dt>
              <dd>
                <span className={styles.mono}>{subject.slug}</span>
                <span className={styles.subtle}>{t("subjectDetail.slugHint")}</span>
              </dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.topics")}</dt>
              <dd>{t("subjectDetail.topicsValue", { active: subject.activeTopicCount, total: subject.topicCount })}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.published")}</dt>
              <dd>{format.number(subject.publishedCount)}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.drafts")}</dt>
              <dd>{format.number(subject.draftCount)}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjectDetail.allQuestions")}</dt>
              <dd>{format.number(subject.questionCount)}</dd>
            </div>
            {subject.updatedAt ? (
              <div className={styles.detailRow}>
                <dt>{t("common.updated")}</dt>
                <dd>{format.dateTime(new Date(subject.updatedAt), { dateStyle: "medium" })}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>
    </div>
  );
}

export async function SubjectNewView({
  catalogue,
  routes,
  createAction,
}: {
  catalogue: CatalogueOption[] | null;
  routes: ContentRoutes;
  createAction: FormAction;
}) {
  const t = await getTranslations("admin.manage");

  return (
    <div className={dash.dashboard}>
      <PageHead back={{ href: routes.subjects, label: t("subjectDetail.allSubjects") }} title={t("subjectForm.newTitle")} subtitle={t("subjectForm.newSubtitle")} />
      {catalogue === null ? (
        <p className={dash.error} role="alert">
          {t("common.loadError")}
        </p>
      ) : catalogue.length === 0 ? (
        <section className={cn(dash.card, styles.formCard)}>
          <EmptyPanel
            icon={BookOpen}
            title={t("subjectForm.allAddedTitle")}
            body={t("subjectForm.allAddedBody")}
            action={
              <Link href={routes.subjects} className={styles.buttonSecondary}>
                {t("subjectDetail.allSubjects")}
              </Link>
            }
          />
        </section>
      ) : (
        <section className={cn(dash.card, dash.panel, styles.formCard)} aria-label={t("subjectForm.newTitle")}>
          <SubjectForm action={createAction} cancelHref={routes.subjects} catalogue={catalogue} />
        </section>
      )}
    </div>
  );
}
