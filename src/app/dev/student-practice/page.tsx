import { notFound } from "next/navigation";

import { PracticeSetupForm } from "@/components/student/practice/practice-setup-form";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import { FIXTURE_PRACTICE_BANK } from "@/lib/student/practice/fixtures";

/**
 * Development fixture for objective practice setup (no auth, no live RPC).
 */
export default async function DevStudentPracticePage({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string }>;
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

  const topics = [
    {
      id: "ft-1",
      name: "Comprehension",
      objectiveCount: FIXTURE_PRACTICE_BANK.filter((q) => q.topicId === "ft-1").length,
    },
    {
      id: "ft-2",
      name: "Grammar",
      objectiveCount: FIXTURE_PRACTICE_BANK.filter((q) => q.topicId === "ft-2").length,
    },
  ];

  return (
    <StudentShell
      fullName="Ama Mensah"
      userId="fixture-practice"
      theme={theme}
      onboarding={onboarding}
    >
      <PracticeSetupForm
        subjectId="fixture-english"
        subjectSlug="english-language"
        subjectName="English Language"
        topics={topics}
        availableAllTopics={FIXTURE_PRACTICE_BANK.length}
        entitled
        fixtureMode
      />
    </StudentShell>
  );
}
