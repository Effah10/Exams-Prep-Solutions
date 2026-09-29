import { notFound } from "next/navigation";

import { PracticeSetupForm } from "@/components/student/practice/practice-setup-form";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import { FIXTURE_PRACTICE_BANK } from "@/lib/student/practice/fixtures";

/**
 * Development fixture for objective practice setup (no auth, no live RPC).
 * ?access=required|unknown  ?single=1 (one topic with one question)  ?topic=ft-2  ?resume=1  ?theme=dark
 */
export default async function DevStudentPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; access?: string; single?: string; topic?: string; resume?: string }>;
}) {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const onboarding = {
    ...emptyOnboardingRecord("fixture-practice"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };

  const single = params.single === "1";
  const countFor = (topicId: string) => FIXTURE_PRACTICE_BANK.filter((q) => q.topicId === topicId).length;
  const topics = single
    ? [
        { id: "ft-1", name: "Comprehension", objectiveCount: 0 },
        { id: "ft-2", name: "Grammar", objectiveCount: 1 },
      ]
    : [
        { id: "ft-1", name: "Comprehension", objectiveCount: countFor("ft-1") },
        { id: "ft-2", name: "Grammar", objectiveCount: countFor("ft-2") },
      ];
  const initialTopic = topics.find((topic) => topic.id === params.topic);

  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-practice" theme={theme} onboarding={onboarding}>
      <PracticeSetupForm
        subjectId="fixture-english"
        subjectSlug="english-language"
        subjectName="English Language"
        topics={topics}
        availableAllTopics={single ? 1 : FIXTURE_PRACTICE_BANK.length}
        access={params.access === "required" ? "required" : params.access === "unknown" ? "unknown" : "entitled"}
        initialTopicId={initialTopic?.id}
        initialTopicCount={initialTopic?.objectiveCount ?? null}
        resumeHref={params.resume === "1" ? "/dev/student-practice/session?attemptId=fixture" : null}
        fixtureMode
      />
    </StudentShell>
  );
}
