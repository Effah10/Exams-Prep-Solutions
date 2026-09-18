import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StatusBadge } from "@/components/admin/status-badge";
import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { listQuestions, listSubjects, listTopics } from "@/lib/content/queries";
import { adminRoutes } from "@/lib/constants/routes";
import type { DifficultyLevel, QuestionStatus, QuestionType } from "@/types";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminQuestions") };
}

export default async function AdminQuestionsPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    subject?: string;
    topic?: string;
    type?: string;
    year?: string;
    difficulty?: string;
    status?: string;
    page?: string;
  }>;
}) {
  const params = await searchParams;
  const [subjects, topics, result] = await Promise.all([
    listSubjects(),
    listTopics(params.subject || undefined),
    listQuestions({
      q: params.q,
      subjectId: params.subject,
      topicId: params.topic,
      type: params.type as QuestionType | undefined,
      year: params.year ? Number(params.year) : undefined,
      difficulty: params.difficulty as DifficultyLevel | undefined,
      status: params.status as QuestionStatus | undefined,
      page: params.page ? Number(params.page) : 1,
    }),
  ]);
  const t = await getTranslations("admin.questions");
  const format = await getFormatter();

  const typeLabel = (type: string) => (type === "theory" ? t("theory") : t("objective"));

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title={t("title")}
        description={t("description")}
        actions={
          <>
            <Button href={`${adminRoutes.questionNew}?type=objective`} variant="secondary">
              {t("objective")}
            </Button>
            <Button href={`${adminRoutes.questionNew}?type=theory`}>{t("theory")}</Button>
          </>
        }
      />
      <Card>
        <form method="get" className="grid gap-3 md:grid-cols-3 lg:grid-cols-4">
          <Input name="q" placeholder={t("searchPlaceholder")} defaultValue={params.q ?? ""} />
          <Select name="subject" defaultValue={params.subject ?? ""}>
            <option value="">{t("allSubjects")}</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.name}
              </option>
            ))}
          </Select>
          <Select name="topic" defaultValue={params.topic ?? ""}>
            <option value="">{t("allTopics")}</option>
            {topics.map((topic) => (
              <option key={topic.id} value={topic.id}>
                {topic.name}
              </option>
            ))}
          </Select>
          <Select name="type" defaultValue={params.type ?? ""}>
            <option value="">{t("allTypes")}</option>
            <option value="objective">{t("objective")}</option>
            <option value="theory">{t("theory")}</option>
          </Select>
          <Input name="year" type="number" placeholder={t("year")} defaultValue={params.year ?? ""} />
          <Select name="difficulty" defaultValue={params.difficulty ?? ""}>
            <option value="">{t("allDifficulty")}</option>
            <option value="easy">{t("easy")}</option>
            <option value="medium">{t("medium")}</option>
            <option value="hard">{t("hard")}</option>
          </Select>
          <Select name="status" defaultValue={params.status ?? ""}>
            <option value="">{t("allStatus")}</option>
            <option value="draft">{t("draft")}</option>
            <option value="published">{t("published")}</option>
            <option value="archived">{t("archived")}</option>
          </Select>
          <Button type="submit" variant="secondary">
            {t("apply")}
          </Button>
        </form>
      </Card>
      {result.items.length === 0 ? (
        <EmptyState title={t("emptyTitle")} description={t("emptyBody")}>
          <Button href={adminRoutes.questionNew}>{t("add")}</Button>
        </EmptyState>
      ) : (
        <Card className="overflow-hidden p-0">
          <ul>
            {result.items.map((question) => (
              <li key={question.id} className="border-b border-border px-4 py-4 last:border-b-0">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
                  <div>
                    <Link href={`${adminRoutes.questions}/${question.id}`} className="font-medium hover:text-sea-blue">
                      {question.questionText.length > 140
                        ? `${question.questionText.slice(0, 140)}…`
                        : question.questionText}
                    </Link>
                    <p className="mt-1 text-sm text-muted">
                      {question.subjectName} · {question.topicName} · {typeLabel(question.questionType)}
                      {question.year ? ` · ${format.number(question.year, { useGrouping: false })}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge value={question.status} />
                    <Button href={`${adminRoutes.questions}/${question.id}`} variant="secondary">
                      {t("open")}
                    </Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
          {result.pageCount > 1 ? (
            <div className="flex items-center justify-between px-4 py-3 text-sm">
              <p className="text-muted">
                {t("page", { page: format.number(result.page), pageCount: format.number(result.pageCount) })}
              </p>
              <div className="flex gap-2">
                {result.page > 1 ? (
                  <Button href={`${adminRoutes.questions}?${toQuery(params, result.page - 1)}`} variant="secondary">
                    {t("previous")}
                  </Button>
                ) : null}
                {result.page < result.pageCount ? (
                  <Button href={`${adminRoutes.questions}?${toQuery(params, result.page + 1)}`} variant="secondary">
                    {t("next")}
                  </Button>
                ) : null}
              </div>
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}

function toQuery(
  params: Record<string, string | undefined>,
  page: number,
) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value && key !== "page") {
      search.set(key, value);
    }
  });
  search.set("page", String(page));
  return search.toString();
}
