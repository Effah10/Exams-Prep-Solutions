import { notFound } from "next/navigation";

import { StudentRevisionPlanView } from "@/components/student/revision-plan/student-revision-plan-view";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { RevisionPlan } from "@/lib/student/revision-plan/types";

/** Visual fixture only. It does not read attempts, answer keys, or the live database. */
const FIXTURE: RevisionPlan = {
  planId: "fixture-plan",
  createdAt: "2026-10-16T10:00:00.000Z",
  updatedAt: "2026-10-16T10:00:00.000Z",
  minimumEvidence: 5,
  weakAccuracyBelow: 60,
  entitled: true,
  activities: [
    {
      id: "fixture-a1",
      kind: "weak_topic",
      status: "ready",
      position: 1,
      subjectId: "fixture-maths",
      subjectSlug: "mathematics",
      subjectName: "Mathematics",
      topicId: "fixture-algebra",
      topicName: "Algebra",
      evidenceScored: 10,
      evidenceCorrect: 4,
      evidenceAccuracy: 40,
      recommendedCount: 10,
      availableCount: 14,
      attemptId: null,
      completedAt: null,
    },
    {
      id: "fixture-a2",
      kind: "general_subject",
      status: "in_progress",
      position: 2,
      subjectId: "fixture-english",
      subjectSlug: "english-language",
      subjectName: "English Language",
      topicId: null,
      topicName: null,
      evidenceScored: null,
      evidenceCorrect: null,
      evidenceAccuracy: null,
      recommendedCount: 5,
      availableCount: 8,
      attemptId: "fixture-attempt",
      completedAt: null,
    },
    {
      id: "fixture-a3",
      kind: "general_subject",
      status: "unavailable",
      position: 3,
      subjectId: "fixture-social",
      subjectSlug: "social-studies",
      subjectName: "Social Studies",
      topicId: null,
      topicName: null,
      evidenceScored: null,
      evidenceCorrect: null,
      evidenceAccuracy: null,
      recommendedCount: 20,
      availableCount: 0,
      attemptId: null,
      completedAt: null,
    },
  ],
  completed: [
    {
      id: "fixture-done",
      kind: "weak_topic",
      status: "completed",
      subjectId: "fixture-maths",
      subjectSlug: "mathematics",
      subjectName: "Mathematics",
      topicId: "fixture-geometry",
      topicName: "Geometry",
      evidenceScored: 6,
      evidenceCorrect: 2,
      evidenceAccuracy: 33.3,
      recommendedCount: 5,
      availableCount: null,
      attemptId: "fixture-done-attempt",
      completedAt: "2026-10-15T18:00:00.000Z",
    },
  ],
};

export default async function StudentRevisionPlanFixturePage({
  searchParams,
}: {
  searchParams: Promise<{ empty?: string; theme?: string; count?: string }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") notFound();
  const query = await searchParams;
  const count = query.count === "1" ? 1 : query.count === "2" ? 2 : 3;
  const plan = query.empty === "1"
    ? { ...FIXTURE, activities: [], completed: [] }
    : { ...FIXTURE, activities: FIXTURE.activities.slice(0, count) };
  return (
    <StudentShell
      fullName="Ama Mensah"
      userId="fixture-student"
      theme={query.theme === "dark" ? "dark" : "light"}
      onboarding={{
        ...emptyOnboardingRecord("fixture-student"),
        invitationSeenAt: "2026-01-01T00:00:00.000Z",
        tourDismissedAt: "2026-01-01T00:00:00.000Z",
      }}
      studyActionKind="explore"
    >
      <StudentRevisionPlanView status="ok" plan={plan} />
    </StudentShell>
  );
}
