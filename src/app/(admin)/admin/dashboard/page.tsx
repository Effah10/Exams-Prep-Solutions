import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import { adminRoutes } from "@/lib/constants/routes";
import { listQuestions, listSubjects, listTopics } from "@/lib/content/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminOverview") };
}

export default async function AdminDashboardPage() {
  const auth = await requireAdmin();

  if (!isAdminAuth(auth)) {
    return null;
  }

  const [subjects, topics, questions] = await Promise.all([
    listSubjects(),
    listTopics(),
    listQuestions({ page: 1 }),
  ]);

  const { profile, user } = auth;
  const t = await getTranslations("admin");
  const tDash = await getTranslations("admin.dashboard");
  const format = await getFormatter();

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-medium text-sea-blue">{t("workspace")}</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">{t("hello", { name: profile.fullName })}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          {t("lede", { email: user.email ?? "" })}
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <p className="text-sm text-muted">{tDash("subjects")}</p>
          <p className="mt-2 text-3xl font-semibold">{format.number(subjects.length)}</p>
          <Link href={adminRoutes.subjects} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            {tDash("manageSubjects")}
          </Link>
        </Card>
        <Card>
          <p className="text-sm text-muted">{tDash("topics")}</p>
          <p className="mt-2 text-3xl font-semibold">{format.number(topics.length)}</p>
          <Link href={adminRoutes.topics} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            {tDash("manageTopics")}
          </Link>
        </Card>
        <Card>
          <p className="text-sm text-muted">{tDash("questions")}</p>
          <p className="mt-2 text-3xl font-semibold">{format.number(questions.total)}</p>
          <Link href={adminRoutes.questions} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            {tDash("manageQuestions")}
          </Link>
        </Card>
      </div>
      {questions.total === 0 ? (
        <EmptyState title={tDash("emptyTitle")} description={tDash("emptyBody")}>
          <Button href={adminRoutes.questionNew}>{tDash("addQuestion")}</Button>
        </EmptyState>
      ) : null}
    </div>
  );
}
