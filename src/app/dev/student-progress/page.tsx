import { notFound } from "next/navigation";

import { StudentProgressView } from "@/components/student/progress/student-progress-view";
import { parseProgressMode, parseProgressPage } from "@/lib/student/progress/links";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { ProgressHistory, ProgressSummary } from "@/lib/student/progress/parse";

/** Visual fixture only. It does not read attempts, answer keys, or the live database. */
const SUMMARY: ProgressSummary = {
  minimumEvidence: 5,
  weakAccuracyBelow: 60,
  completed: { learn: 2, pastPaper: 1, mockInstant: 1, mockEnd: 1 },
  scoredAnswers: 8,
  correctAnswers: 4,
  unanswered: 2,
  accuracy: 50,
  assessment: { scored: 4, correct: 1, accuracy: 25 },
  subjects: [
    { id: "maths", name: "Mathematics", slug: "mathematics", scored: 8, correct: 4, unanswered: 2, accuracy: 50, assessmentScored: 4, assessmentCorrect: 1, assessmentAccuracy: 25 },
  ],
  weakTopics: [
    { subjectId: "maths", subjectSlug: "mathematics", topicId: "algebra", topicName: "Algebra", scored: 6, correct: 3, accuracy: 50, practiseAvailable: true },
  ],
  limitedTopics: [
    { subjectId: "maths", subjectSlug: "mathematics", topicId: "geometry", topicName: "Geometry", scored: 2, correct: 0, accuracy: 0 },
  ],
};

const HISTORY: ProgressHistory = {
  total: 2,
  limit: 10,
  offset: 0,
  items: [
    {
      id: "fixture-instant",
      subjectId: "maths",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "mock",
      feedbackMode: "instant",
      submittedAt: "2026-10-02T09:00:00.000Z",
      percentage: 40,
      href: "/student/mock/fixture-instant/results",
    },
    {
      id: "fixture-end",
      subjectId: "maths",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "mock",
      feedbackMode: "end",
      submittedAt: "2026-10-01T09:00:00.000Z",
      percentage: 80,
      href: "/student/mock/fixture-end/results",
    },
  ],
};

export default async function StudentProgressFixture({
  searchParams,
}: {
  searchParams: Promise<{ empty?: string; theme?: string; mode?: string; subject?: string; page?: string }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") notFound();
  const params = await searchParams;
  const empty = params.empty === "1";
  const summary: ProgressSummary = empty
    ? { ...SUMMARY, completed: { learn: 0, pastPaper: 0, mockInstant: 0, mockEnd: 0 }, scoredAnswers: 0, correctAnswers: 0, unanswered: 0, accuracy: null, assessment: { scored: 0, correct: 0, accuracy: null }, subjects: [], weakTopics: [], limitedTopics: [] }
    : SUMMARY;
  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-student" theme={params.theme === "dark" ? "dark" : "light"} onboarding={{ ...emptyOnboardingRecord("fixture-student"), invitationSeenAt: "2026-01-01T00:00:00.000Z", tourDismissedAt: "2026-01-01T00:00:00.000Z" }} studyActionKind="explore">
      <StudentProgressView status="ok" summary={summary} history={empty ? { total: 0, limit: 10, offset: 0, items: [] } : HISTORY} mode={parseProgressMode(params.mode)} subject={params.subject ?? ""} page={parseProgressPage(params.page)} fixture />
    </StudentShell>
  );
}
