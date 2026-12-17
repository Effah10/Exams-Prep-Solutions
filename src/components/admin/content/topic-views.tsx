import { BookOpen, ListTree, Plus } from "@/components/ui/server-icons";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import type { ContentRoutes } from "@/components/admin/content/content-routes";
import { ActiveState, Banner, EmptyPanel, PageHead, PersistFields } from "@/components/admin/content/content-parts";
import { AdminSelectField } from "@/components/admin/content/admin-select";
import { StatusToggle } from "@/components/admin/content/status-toggle";
import { TopicForm } from "@/components/admin/content/topic-form";
import type {
  AdminSubjectRow,
  AdminTopicRow,
  ManageFormState,
  ManageNotice,
  ManageStatusState,
} from "@/lib/content/manage-rules";
import { cn } from "@/utils/cn";
import dash from "@/components/admin/admin-dashboard.module.css";
import styles from "@/components/admin/content/admin-content.module.css";

type FormAction = (state: ManageFormState, formData: FormData) => Promise<ManageFormState>;
type StatusAction = (state: ManageStatusState, formData: FormData) => Promise<ManageStatusState>;
type Translate = Awaited<ReturnType<typeof getTranslations<"admin.manage">>>;

export async function TopicsListView({
  subjects,
  selected,
  topics,
  canEdit,
  notice,
  highlightId,
  routes,
  statusAction,
}: {
  subjects: AdminSubjectRow[] | null;
  selected: AdminSubjectRow | null;
  topics: AdminTopicRow[] | null;
  canEdit: boolean;
  notice: ManageNotice | null;
  highlightId?: string;
  routes: ContentRoutes;
  statusAction: StatusAction;
}) {
  const t = await getTranslations("admin.manage");
  const format = await getFormatter();
  const addLink = selected ? (
    <Link href={routes.topicNew(selected.id)} className={styles.button}>
      <Plus aria-hidden="true" size={18} />
      {t("topics.add")}
    </Link>
  ) : null;

  return (
    <div className={dash.dashboard}>
      <PageHead title={t("topics.title")} subtitle={t("topics.subtitle")} actions={canEdit ? addLink : null} />
      {notice ? <Banner tone="success">{t(`notices.${notice}`)}</Banner> : null}
      {!canEdit ? <Banner tone="info">{t("common.viewOnly")}</Banner> : null}

      {subjects === null ? (
        <p className={dash.error} role="alert">
          {t("common.loadError")}
        </p>
      ) : subjects.length === 0 || !selected ? (
        <section className={dash.card}>
          <EmptyPanel
            icon={BookOpen}
            title={t("topics.noSubjectsTitle")}
            body={canEdit ? t("topics.noSubjectsBody") : t("subjects.emptyBodyView")}
            action={
              canEdit ? (
                <Link href={routes.subjectNew} className={styles.button}>
                  <Plus aria-hidden="true" size={18} />
                  {t("subjects.add")}
                </Link>
              ) : null
            }
          />
        </section>
      ) : (
        <div className={styles.topicsLayout}>
          <nav className={cn(dash.card, dash.panel, styles.pickerPanel)} aria-labelledby="topic-subjects-heading">
            <h2 id="topic-subjects-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("topics.subjectsTitle")}
            </h2>
            <ul className={styles.pickerList}>
              {subjects.map((subject) => (
                <li key={subject.id}>
                  <Link
                    href={routes.topics(subject.id)}
                    className={cn(styles.pickerLink, !subject.isActive && styles.pickerMuted)}
                    aria-current={subject.id === selected.id ? "page" : undefined}
                  >
                    <span className={styles.pickerName}>
                      {subject.name}
                      {!subject.isActive ? <span className={styles.subtle}> · {t("common.inactive")}</span> : null}
                    </span>
                    <span className={styles.pickerCount}>
                      <span aria-hidden="true">{format.number(subject.topicCount)}</span>
                      <span className="sr-only">{t("subjects.topicCount", { count: subject.topicCount })}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          <form method="get" action={routes.topicsForm} className={cn(dash.card, styles.pickerSelect)}>
            <PersistFields values={routes.persist} />
            <div>
              <label id="topic-subject-label" htmlFor="topic-subject" className={styles.label}>
                {t("topics.subjectPicker")}
              </label>
              <AdminSelectField
                id="topic-subject"
                labelId="topic-subject-label"
                name="subject"
                allValue={null}
                defaultValue={selected.id}
                options={subjects.map((subject) => ({
                  value: subject.id,
                  label: subject.name,
                  tag: subject.isActive ? undefined : t("common.inactive"),
                }))}
              />
            </div>
            <button type="submit" className={styles.buttonSecondary}>
              {t("topics.show")}
            </button>
          </form>

          <section className={cn(dash.card, dash.panel)} aria-labelledby="topics-heading">
            <div className={dash.panelHead}>
              <div>
                <h2 id="topics-heading" className={dash.sectionTitle}>
                  {selected.name}
                </h2>
                <p className={dash.panelDescription}>{t("subjects.topicCount", { count: topics?.length ?? selected.topicCount })}</p>
              </div>
              <Link href={routes.subject(selected.id)} className={dash.panelLink}>
                {t("topics.subjectDetails")}
              </Link>
            </div>

            {!selected.isActive ? (
              <div className={styles.panelBanner}>
                <Banner tone="warn">{t("topics.subjectInactive")}</Banner>
              </div>
            ) : null}

            {topics === null ? (
              <p className={dash.error} role="alert">
                {t("common.loadError")}
              </p>
            ) : topics.length === 0 ? (
              <EmptyPanel
                icon={ListTree}
                headingLevel={3}
                title={t("topics.emptyTitle", { subject: selected.name })}
                body={canEdit ? t("topics.emptyBody") : t("topics.emptyBodyView")}
                action={canEdit ? addLink : null}
              />
            ) : (
              <>
                <div className={cn(dash.tableWrap, styles.desktopOnly)}>
                  <table className={dash.dataTable}>
                    <caption className="sr-only">{t("topics.tableCaption", { subject: selected.name })}</caption>
                    <thead>
                      <tr>
                        <th scope="col" className={dash.num}>
                          {t("topics.columns.order")}
                        </th>
                        <th scope="col">{t("topics.columns.topic")}</th>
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
                      {topics.map((topic) => (
                        <tr key={topic.id} className={topic.id === highlightId ? styles.highlight : undefined}>
                          <td className={dash.num}>{format.number(topic.displayOrder)}</td>
                          <th scope="row">
                            <TopicName topic={topic} routes={routes} />
                          </th>
                          <td className={dash.num}>{format.number(topic.publishedCount)}</td>
                          <td className={dash.num}>{format.number(topic.draftCount)}</td>
                          <td>
                            <ActiveState active={topic.isActive} label={topic.isActive ? t("common.active") : t("common.inactive")} />
                          </td>
                          <td className={styles.actionsCol}>
                            <TopicRowActions topic={topic} canEdit={canEdit} routes={routes} statusAction={statusAction} t={t} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className={cn(styles.cards, styles.phoneOnly)}>
                  {topics.map((topic) => (
                    <li key={topic.id} className={cn(styles.cardItem, topic.id === highlightId && styles.highlight)}>
                      <div className={styles.cardTop}>
                        <TopicName topic={topic} routes={routes} />
                        <ActiveState active={topic.isActive} label={topic.isActive ? t("common.active") : t("common.inactive")} />
                      </div>
                      <div className={styles.cardMeta}>
                        <span>{t("topics.orderValue", { order: topic.displayOrder })}</span>
                        <span>{t("subjects.publishedCount", { count: topic.publishedCount })}</span>
                        <span>{t("subjects.draftCount", { count: topic.draftCount })}</span>
                      </div>
                      <div className={styles.cardActions}>
                        <TopicRowActions topic={topic} canEdit={canEdit} routes={routes} statusAction={statusAction} t={t} />
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      )}
    </div>
  );
}

function TopicName({ topic, routes }: { topic: AdminTopicRow; routes: ContentRoutes }) {
  return (
    <span className={styles.nameCell}>
      <Link href={routes.topic(topic.id)} className={styles.nameLink}>
        {topic.name}
      </Link>
      {topic.syllabusReference ? <span className={styles.subtle}>{topic.syllabusReference}</span> : null}
    </span>
  );
}

function TopicRowActions({
  topic,
  canEdit,
  routes,
  statusAction,
  t,
}: {
  topic: AdminTopicRow;
  canEdit: boolean;
  routes: ContentRoutes;
  statusAction: StatusAction;
  t: Translate;
}) {
  return (
    <div className={styles.rowActions}>
      <Link
        href={routes.topic(topic.id)}
        className={styles.buttonQuiet}
        aria-label={t(canEdit ? "common.editNamed" : "common.viewNamed", { name: topic.name })}
      >
        {canEdit ? t("common.edit") : t("common.view")}
      </Link>
      {canEdit ? <StatusToggle action={statusAction} id={topic.id} active={topic.isActive} name={topic.name} /> : null}
    </div>
  );
}

export async function TopicDetailView({
  topic,
  canEdit,
  notice,
  routes,
  updateAction,
}: {
  topic: AdminTopicRow;
  canEdit: boolean;
  notice: ManageNotice | null;
  routes: ContentRoutes;
  updateAction: FormAction;
}) {
  const t = await getTranslations("admin.manage");
  const format = await getFormatter();

  return (
    <div className={dash.dashboard}>
      <PageHead
        back={{ href: routes.topics(topic.subjectId), label: t("topicDetail.back", { subject: topic.subjectName }) }}
        title={topic.name}
        subtitle={canEdit ? t("topicDetail.subtitleEdit", { subject: topic.subjectName }) : t("topicDetail.subtitleView", { subject: topic.subjectName })}
      />
      {notice ? <Banner tone="success">{t(`notices.${notice}`)}</Banner> : null}
      {!canEdit ? <Banner tone="info">{t("common.viewOnly")}</Banner> : null}
      {!topic.subjectActive ? <Banner tone="warn">{t("topics.subjectInactive")}</Banner> : null}

      <div className={styles.split}>
        {canEdit ? (
          <section className={cn(dash.card, dash.panel)} aria-labelledby="topic-form-heading">
            <h2 id="topic-form-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("topicDetail.formTitle")}
            </h2>
            <TopicForm
              action={updateAction}
              cancelHref={routes.topics(topic.subjectId)}
              topic={{
                id: topic.id,
                subjectName: topic.subjectName,
                name: topic.name,
                syllabusReference: topic.syllabusReference,
                description: topic.description,
                displayOrder: topic.displayOrder,
                isActive: topic.isActive,
              }}
            />
          </section>
        ) : (
          <section className={cn(dash.card, dash.panel)} aria-labelledby="topic-about-heading">
            <h2 id="topic-about-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
              {t("topicDetail.aboutTitle")}
            </h2>
            <dl className={styles.details}>
              <div className={styles.detailRow}>
                <dt>{t("topicForm.name")}</dt>
                <dd>{topic.name}</dd>
              </div>
              <div className={styles.detailRow}>
                <dt>{t("topicForm.reference")}</dt>
                <dd>{topic.syllabusReference || t("topicDetail.none")}</dd>
              </div>
              <div className={styles.detailRow}>
                <dt>{t("topicForm.description")}</dt>
                <dd>{topic.description || t("subjectDetail.noDescription")}</dd>
              </div>
              <div className={styles.detailRow}>
                <dt>{t("topicForm.order")}</dt>
                <dd>{format.number(topic.displayOrder)}</dd>
              </div>
            </dl>
          </section>
        )}

        <section className={cn(dash.card, dash.panel)} aria-labelledby="topic-details-heading">
          <h2 id="topic-details-heading" className={cn(dash.sectionTitle, dash.panelTitleSpaced)}>
            {t("subjectDetail.detailsTitle")}
          </h2>
          <dl className={styles.details}>
            <div className={styles.detailRow}>
              <dt>{t("topicForm.subject")}</dt>
              <dd>
                <Link href={routes.subject(topic.subjectId)} className={styles.nameLink}>
                  {topic.subjectName}
                </Link>
              </dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.status")}</dt>
              <dd>
                <ActiveState active={topic.isActive} label={topic.isActive ? t("common.active") : t("common.inactive")} />
              </dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.published")}</dt>
              <dd>{format.number(topic.publishedCount)}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjects.columns.drafts")}</dt>
              <dd>{format.number(topic.draftCount)}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjectDetail.allQuestions")}</dt>
              <dd>{format.number(topic.questionCount)}</dd>
            </div>
            <div className={styles.detailRow}>
              <dt>{t("subjectDetail.slug")}</dt>
              <dd>
                <span className={styles.mono}>{topic.slug}</span>
              </dd>
            </div>
            {topic.updatedAt ? (
              <div className={styles.detailRow}>
                <dt>{t("common.updated")}</dt>
                <dd>{format.dateTime(new Date(topic.updatedAt), { dateStyle: "medium" })}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>
    </div>
  );
}

export async function TopicNewView({
  subjects,
  defaultSubjectId,
  routes,
  createAction,
}: {
  subjects: AdminSubjectRow[] | null;
  defaultSubjectId?: string;
  routes: ContentRoutes;
  createAction: FormAction;
}) {
  const t = await getTranslations("admin.manage");
  const selected = subjects?.find((subject) => subject.id === defaultSubjectId);
  const back = selected
    ? { href: routes.topics(selected.id), label: t("topicDetail.back", { subject: selected.name }) }
    : { href: routes.topics(), label: t("topics.title") };

  return (
    <div className={cn(dash.dashboard, styles.formPage)}>
      <PageHead back={back} title={t("topicForm.newTitle")} subtitle={t("topicForm.newSubtitle")} />
      {subjects === null ? (
        <p className={dash.error} role="alert">
          {t("common.loadError")}
        </p>
      ) : subjects.length === 0 ? (
        <section className={cn(dash.card, styles.formCard)}>
          <EmptyPanel
            icon={BookOpen}
            title={t("topics.noSubjectsTitle")}
            body={t("topics.noSubjectsBody")}
            action={
              <Link href={routes.subjectNew} className={styles.button}>
                <Plus aria-hidden="true" size={18} />
                {t("subjects.add")}
              </Link>
            }
          />
        </section>
      ) : (
        <section className={cn(dash.card, dash.panel, styles.formCard)} aria-label={t("topicForm.newTitle")}>
          <TopicForm
            action={createAction}
            cancelHref={back.href}
            subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.isActive }))}
            defaultSubjectId={selected?.id}
          />
        </section>
      )}
    </div>
  );
}
