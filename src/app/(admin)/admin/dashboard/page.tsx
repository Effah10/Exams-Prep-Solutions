import type { Metadata } from "next";
import Link from "next/link";

import { EmptyState } from "@/components/feedback/empty-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { isAdminAuth, requireAdmin } from "@/lib/auth/require-admin";
import { adminRoutes } from "@/lib/constants/routes";
import { listQuestions, listSubjects, listTopics } from "@/lib/content/queries";

export const metadata: Metadata = {
  title: "Admin overview",
};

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

  return (
    <div className="space-y-6">
      <div>
        <p className="text-sm font-medium text-sea-blue">Admin workspace</p>
        <h1 className="mt-1 text-2xl font-semibold text-foreground">Hello, {profile.fullName}</h1>
        <p className="mt-2 max-w-2xl text-sm leading-6 text-muted">
          Signed in as {user.email}. Build subjects, topics and questions here.
        </p>
      </div>
      <div className="grid gap-4 md:grid-cols-3">
        <Card>
          <p className="text-sm text-muted">Subjects</p>
          <p className="mt-2 text-3xl font-semibold">{subjects.length}</p>
          <Link href={adminRoutes.subjects} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            Manage subjects
          </Link>
        </Card>
        <Card>
          <p className="text-sm text-muted">Topics</p>
          <p className="mt-2 text-3xl font-semibold">{topics.length}</p>
          <Link href={adminRoutes.topics} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            Manage topics
          </Link>
        </Card>
        <Card>
          <p className="text-sm text-muted">Questions</p>
          <p className="mt-2 text-3xl font-semibold">{questions.total}</p>
          <Link href={adminRoutes.questions} className="mt-3 inline-block text-sm font-medium text-sea-blue hover:underline">
            Manage questions
          </Link>
        </Card>
      </div>
      {questions.total === 0 ? (
        <EmptyState
          title="No questions yet"
          description="Start with a subject and topic, then add an objective or theory question."
        >
          <Button href={adminRoutes.questionNew}>Add question</Button>
        </EmptyState>
      ) : null}
    </div>
  );
}
