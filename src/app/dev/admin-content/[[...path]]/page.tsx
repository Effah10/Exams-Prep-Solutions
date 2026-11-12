import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import {
  ADMIN_FIXTURE_NAMES,
  adminFixtureAccess,
  allowDevFixtures,
  parseAdminFixturePersona,
} from "@/app/dev/_fixtures/admin";
import { emptyFixtureContent, fixtureContent } from "@/app/dev/_fixtures/content";
import {
  fixtureCreateSubject,
  fixtureCreateTopic,
  fixtureQuestionStatus,
  fixtureSaveQuestion,
  fixtureSaveQuestionEntry,
  fixtureSubjectStatus,
  fixtureTopicStatus,
  fixtureUpdateSubject,
  fixtureUpdateTopic,
} from "@/app/dev/admin-content/actions";
import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminShell } from "@/components/admin/admin-shell";
import { questionRoutesFor, type ContentRoutes } from "@/components/admin/content/content-routes";
import { QuestionBankView, QuestionBatchView, QuestionDetailView, QuestionNewView } from "@/components/admin/content/question-views";
import { memoryQuestionBank, memoryQuestionChoices, memoryQuestionRecord } from "@/lib/content/question-memory-store";
import { parseQuestionFilters, parseQuestionNotice, sanitizeReturnQuery } from "@/lib/content/question-rules";
import { SubjectDetailView, SubjectNewView, SubjectsListView } from "@/components/admin/content/subject-views";
import { TopicDetailView, TopicNewView, TopicsListView } from "@/components/admin/content/topic-views";
import { adminScopeLabel } from "@/lib/admin/labels";
import { adminNavGroups } from "@/lib/admin/navigation";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { memorySubjectRows, memoryTopicRows } from "@/lib/content/manage-memory-store";
import {
  availableCatalogueEntries,
  filterSubjects,
  parseManageNotice,
  parseSubjectFilters,
} from "@/lib/content/manage-rules";

type Search = {
  as?: string;
  theme?: string;
  state?: string;
  reset?: string;
  q?: string;
  status?: string;
  subject?: string;
  notice?: string;
  topic?: string;
  type?: string;
  page?: string;
  from?: string;
};

/**
 * Development-only subjects and topics fixture (no auth, no database). Writes go to process memory.
 * /dev/admin-content/subjects[/new|/:id]  /dev/admin-content/topics[/new|/:id]  /dev/admin-content/questions[/new|/:id]
 * ?as=super|client|viewer|support  ?theme=dark  ?state=error|empty  ?reset=1
 */
export default async function AdminContentDevPreview({
  params,
  searchParams,
}: {
  params: Promise<{ path?: string[] }>;
  searchParams: Promise<Search>;
}) {
  if (!allowDevFixtures()) notFound();

  const [{ path = [] }, query] = await Promise.all([params, searchParams]);
  const persona = parseAdminFixturePersona(query.as);
  const access = adminFixtureAccess(persona);
  const theme = query.theme === "dark" ? "dark" : "light";
  const t = await getTranslations("admin.levels");

  const persist: Record<string, string> = { as: persona, ...(theme === "dark" ? { theme } : {}) };
  const suffix = new URLSearchParams(persist).toString();
  const withQuery = (base: string, extra: Record<string, string> = {}) =>
    `${base}?${new URLSearchParams({ ...extra, ...persist }).toString()}`;
  const base = "/dev/admin-content";
  const routes: ContentRoutes = {
    subjects: `${base}/subjects?${suffix}`,
    subjectNew: `${base}/subjects/new?${suffix}`,
    subject: (id) => `${base}/subjects/${id}?${suffix}`,
    topics: (subjectId) => withQuery(`${base}/topics`, subjectId ? { subject: subjectId } : {}),
    topicNew: (subjectId) => withQuery(`${base}/topics/new`, subjectId ? { subject: subjectId } : {}),
    topic: (id) => `${base}/topics/${id}?${suffix}`,
    subjectsForm: `${base}/subjects`,
    topicsForm: `${base}/topics`,
    persist,
  };

  const content = query.state === "empty" ? emptyFixtureContent() : fixtureContent(query.reset === "1");
  const failed = query.state === "error";
  const subjects = failed ? null : memorySubjectRows(content);
  const canView = hasAdminPermission(access, "content.view");
  const canEdit = hasAdminPermission(access, "content.edit");
  const notice = parseManageNotice(query.notice);
  const [section = "subjects", segment] = path;

  let body: ReactNode;
  if (!canView || ((segment === "new" || segment === "batch") && !canEdit)) {
    body = <AdminAccessState state="forbidden" />;
  } else if (section === "questions") {
    const questionRoutes = questionRoutesFor(`${base}/questions`, persist);
    const choices = failed ? null : memoryQuestionChoices(content);
    const permissions = { edit: canEdit, publish: hasAdminPermission(access, "content.publish") };
    const from = sanitizeReturnQuery(query.from);
    if (segment === "new") {
      body = (
        <QuestionNewView
          type={query.type === "theory" ? "theory" : "objective"}
          subjectId={query.subject}
          topicId={query.topic}
          choices={choices}
          canPublish={permissions.publish}
          from={from}
          routes={questionRoutes}
          saveAction={fixtureSaveQuestion.bind(null, persona)}
          entryAction={fixtureSaveQuestionEntry.bind(null, persona)}
        />
      );
    } else if (segment === "batch") {
      body = (
        <QuestionBatchView
          type={query.type === "theory" ? "theory" : "objective"}
          subjectId={query.subject}
          topicId={query.topic}
          choices={choices}
          canPublish={permissions.publish}
          from={from}
          routes={questionRoutes}
          entryAction={fixtureSaveQuestionEntry.bind(null, persona)}
        />
      );
    } else if (segment) {
      const record = memoryQuestionRecord(content, segment);
      if (!record) notFound();
      body = (
        <QuestionDetailView
          record={record}
          choices={choices}
          permissions={permissions}
          notice={parseQuestionNotice(query.notice)}
          from={from}
          routes={questionRoutes}
          saveAction={fixtureSaveQuestion.bind(null, persona)}
          statusAction={fixtureQuestionStatus.bind(null, persona)}
        />
      );
    } else {
      const filters = parseQuestionFilters(query);
      const bankPage = failed ? null : memoryQuestionBank(content, filters);
      const summary = {
        total: content.questions.length,
        draft: content.questions.filter((row) => row.status === "draft").length,
        published: content.questions.filter((row) => row.status === "published").length,
        archived: content.questions.filter((row) => row.status === "archived").length,
      };
      body = (
        <QuestionBankView
          page={bankPage}
          choices={choices}
          filters={filters}
          papers={[]}
          summary={summary}
          canEdit={canEdit}
          routes={questionRoutes}
        />
      );
    }
  } else if (section === "topics") {
    if (segment === "new") {
      body = <TopicNewView subjects={subjects} defaultSubjectId={query.subject} routes={routes} createAction={fixtureCreateTopic.bind(null, persona)} />;
    } else if (segment) {
      const topic = memoryTopicRows(content).find((row) => row.id === segment);
      if (!topic) notFound();
      body = <TopicDetailView topic={topic} canEdit={canEdit} notice={notice} routes={routes} updateAction={fixtureUpdateTopic.bind(null, persona)} />;
    } else {
      const selected = subjects?.find((row) => row.id === query.subject) ?? subjects?.[0] ?? null;
      body = (
        <TopicsListView
          subjects={subjects}
          selected={selected}
          topics={selected ? memoryTopicRows(content, selected.id) : null}
          canEdit={canEdit}
          notice={notice}
          highlightId={query.topic}
          routes={routes}
          statusAction={fixtureTopicStatus.bind(null, persona)}
        />
      );
    }
  } else if (segment === "new") {
    body = (
      <SubjectNewView
        catalogue={subjects ? availableCatalogueEntries(subjects.map((row) => row.slug)) : null}
        routes={routes}
        createAction={fixtureCreateSubject.bind(null, persona)}
      />
    );
  } else if (segment) {
    const subject = memorySubjectRows(content).find((row) => row.id === segment);
    if (!subject) notFound();
    body = <SubjectDetailView subject={subject} canEdit={canEdit} notice={notice} routes={routes} updateAction={fixtureUpdateSubject.bind(null, persona)} />;
  } else {
    const filters = parseSubjectFilters(query);
    body = (
      <SubjectsListView
        rows={subjects}
        filtered={subjects ? filterSubjects(subjects, filters) : []}
        filters={filters}
        canEdit={canEdit}
        canAdd={subjects !== null && availableCatalogueEntries(subjects.map((row) => row.slug)).length > 0}
        routes={routes}
        statusAction={fixtureSubjectStatus.bind(null, persona)}
      />
    );
  }

  return (
    <AdminShell
      fullName={ADMIN_FIXTURE_NAMES[persona]}
      levelLabel={t(access.level)}
      scopeLabel={adminScopeLabel(access, t("tabtech"))}
      theme={theme}
      navGroups={adminNavGroups(access)}
    >
      {body}
    </AdminShell>
  );
}
