import { notFound } from "next/navigation";

import { StudentProgressView } from "@/components/student/progress/student-progress-view";
import { parseProgressMode, parseProgressPage, parseProgressView } from "@/lib/student/progress/links";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { ProgressHistory, ProgressSummary } from "@/lib/student/progress/parse";
import { FIXTURE_RANKING_SUMMARY } from "@/app/dev/student-rankings/fixture";

/** Visual fixture only. It does not read attempts, answer keys, or the live database. */
const SUMMARY: ProgressSummary = {
  minimumEvidence: 5,
  weakAccuracyBelow: 60,
  completed: { learn: 2, pastPaper: 1, mockInstant: 1, mockEnd: 1, theoryAssessed: 1 },
  scoredAnswers: 8,
  correctAnswers: 4,
  unanswered: 2,
  accuracy: 50,
  assessment: { scored: 4, correct: 1, accuracy: 25 },
  theory: { assessed: 1, awaiting: 1, awarded: 42, maximum: 60, percentage: 70 },
  subjects: [
    { id: "maths", name: "Mathematics", slug: "mathematics", scored: 8, correct: 4, unanswered: 2, accuracy: 50, assessmentScored: 4, assessmentCorrect: 1, assessmentAccuracy: 25, theoryAssessed: 0, theoryAwaiting: 0, theoryAwarded: 0, theoryMaximum: 0, theoryPercentage: null },
    { id: "social", name: "Social Studies", slug: "social-studies", scored: 0, correct: 0, unanswered: 0, accuracy: null, assessmentScored: 0, assessmentCorrect: 0, assessmentAccuracy: null, theoryAssessed: 1, theoryAwaiting: 1, theoryAwarded: 42, theoryMaximum: 60, theoryPercentage: 70 },
  ],
  weakTopics: [
    { subjectId: "maths", subjectSlug: "mathematics", topicId: "algebra", topicName: "Algebra", scored: 6, correct: 3, accuracy: 50, practiseAvailable: true },
  ],
  limitedTopics: [
    { subjectId: "maths", subjectSlug: "mathematics", topicId: "geometry", topicName: "Geometry", scored: 2, correct: 0, accuracy: 0 },
  ],
};

const HISTORY: ProgressHistory = {
  total: 7,
  limit: 5,
  offset: 0,
  items: [
    {
      id: "fixture-theory-awaiting",
      subjectId: "social",
      subjectName: "Social Studies",
      subjectSlug: "social-studies",
      learningMode: "past_paper",
      feedbackMode: null,
      submittedAt: "2026-10-04T09:00:00.000Z",
      percentage: null,
      theory: true,
      awaitingAssessment: true,
      resultUnread: false,
      href: "/student/past-papers/fixture-theory-awaiting/results",
    },
    {
      id: "fixture-theory-marked",
      subjectId: "social",
      subjectName: "Social Studies",
      subjectSlug: "social-studies",
      learningMode: "past_paper",
      feedbackMode: null,
      submittedAt: "2026-10-03T09:00:00.000Z",
      percentage: 70,
      theory: true,
      awaitingAssessment: false,
      resultUnread: true,
      href: "/student/past-papers/fixture-theory-marked/results",
    },
    {
      id: "fixture-instant",
      subjectId: "maths",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "mock",
      feedbackMode: "instant",
      submittedAt: "2026-10-02T09:00:00.000Z",
      percentage: 40,
      theory: false,
      awaitingAssessment: false,
      resultUnread: false,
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
      theory: false,
      awaitingAssessment: false,
      resultUnread: false,
      href: "/student/mock/fixture-end/results",
    },
    {
      id: "fixture-learn-1",
      subjectId: "maths",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "practice",
      feedbackMode: null,
      submittedAt: "2026-09-30T09:00:00.000Z",
      percentage: 60,
      theory: false,
      awaitingAssessment: false,
      resultUnread: false,
      href: "/student/practice/fixture-learn-1/results",
    },
    {
      id: "fixture-learn-2",
      subjectId: "social",
      subjectName: "Social Studies",
      subjectSlug: "social-studies",
      learningMode: "practice",
      feedbackMode: null,
      submittedAt: "2026-09-29T09:00:00.000Z",
      percentage: 20,
      theory: false,
      awaitingAssessment: false,
      resultUnread: false,
      href: "/student/practice/fixture-learn-2/results",
    },
    {
      id: "fixture-learn-3",
      subjectId: "maths",
      subjectName: "Mathematics",
      subjectSlug: "mathematics",
      learningMode: "practice",
      feedbackMode: null,
      submittedAt: "2026-09-28T09:00:00.000Z",
      percentage: 90,
      theory: false,
      awaitingAssessment: false,
      resultUnread: false,
      href: "/student/practice/fixture-learn-3/results",
    },
  ],
};

export default async function StudentProgressFixture({
  searchParams,
}: {
  searchParams: Promise<{ empty?: string; theme?: string; mode?: string; subject?: string; page?: string; history?: string }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") notFound();
  const params = await searchParams;
  const empty = params.empty === "1";
  const summary: ProgressSummary = empty
    ? { ...SUMMARY, completed: { learn: 0, pastPaper: 0, mockInstant: 0, mockEnd: 0, theoryAssessed: 0 }, scoredAnswers: 0, correctAnswers: 0, unanswered: 0, accuracy: null, assessment: { scored: 0, correct: 0, accuracy: null }, theory: { assessed: 0, awaiting: 0, awarded: 0, maximum: 0, percentage: null }, subjects: [], weakTopics: [], limitedTopics: [] }
    : SUMMARY;
  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-student" theme={params.theme === "dark" ? "dark" : "light"} onboarding={{ ...emptyOnboardingRecord("fixture-student"), invitationSeenAt: "2026-01-01T00:00:00.000Z", tourDismissedAt: "2026-01-01T00:00:00.000Z" }} studyActionKind="explore">
      <StudentProgressView status="ok" summary={summary} history={empty ? { total: 0, limit: 5, offset: 0, items: [] } : HISTORY} mode={parseProgressMode(params.mode)} subject={params.subject ?? ""} page={parseProgressPage(params.page)} view={parseProgressView(params.history)} unread={empty ? 0 : 1} ranking={params.empty === "1" ? { participation: FIXTURE_RANKING_SUMMARY.participation, recent: null, overview: null, papers: [] } : FIXTURE_RANKING_SUMMARY} fixture />
    </StudentShell>
  );
}
