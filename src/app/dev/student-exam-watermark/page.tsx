import { notFound } from "next/navigation";

import { MockSessionView } from "@/components/student/mock/mock-session-view";
import { PastPaperSessionView } from "@/components/student/past-papers/past-paper-session-view";
import { StudentShell } from "@/components/student/student-shell";
import type { MockSession } from "@/lib/student/mock/types";
import type { PastPaperSession } from "@/lib/student/past-papers/types";
import type { PracticeQuestionItem } from "@/lib/student/practice/types";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

/**
 * Visual fixture for the exam watermark on objective Past Paper and Mock sessions.
 * No database: answer clicks show locally, then the answer endpoint rejects the fixture attempt and the card offers a retry.
 * ?view=past|mock  ?name=…  ?theme=dark
 */
export default async function StudentExamWatermarkFixture({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; name?: string; theme?: string }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") notFound();
  const params = await searchParams;
  const name = params.name?.trim() || "Ama Mensah";
  const onboarding = { ...emptyOnboardingRecord("fixture-student"), invitationSeenAt: "2026-01-01T00:00:00.000Z", tourDismissedAt: "2026-01-01T00:00:00.000Z" };
  return (
    <StudentShell fullName={name} userId="fixture-student" theme={params.theme === "dark" ? "dark" : "light"} onboarding={onboarding}>
      {params.view === "mock" ? (
        <MockSessionView initialSession={MOCK} subjectName="Mathematics" watermarkName={name} />
      ) : (
        <PastPaperSessionView initialSession={PAST} subjectName="Mathematics" subjectHref="/dev/student-exams" watermarkName={name} />
      )}
    </StudentShell>
  );
}

const SUBJECT_ID = "44444444-4444-4444-8444-444444444444";
const SERVER_NOW = "2026-10-13T10:00:00.000Z";
const EXPIRES_AT = "2026-10-13T11:00:00.000Z";

function question(number: number, text: string, options: string[]): PracticeQuestionItem & { flagged: boolean } {
  return {
    attemptQuestionId: `fixture-aq-${number}`,
    displayOrder: number,
    flagged: false,
    selection: null,
    selectionRevision: 0,
    question: {
      questionId: `fixture-q-${number}`,
      version: 1,
      questionType: "objective",
      questionText: text,
      topicId: null,
      topicName: null,
      sourceNumber: number,
      options: options.map((option, index) => ({ id: `fixture-o-${number}-${index}`, label: "ABCD"[index], text: option, displayOrder: index })),
    },
  };
}

const QUESTIONS = [
  question(1, "Simplify **3x + 5x − 2x**.", ["6x", "10x", "8x", "4x"]),
  question(2, "What is the value of 2³ × 2²?", ["16", "32", "64", "10"]),
  question(3, "Find the next number in the sequence 3, 7, 11, 15, …", ["17", "18", "19", "21"]),
];

const PAST: PastPaperSession = {
  attemptId: "fixture-past-watermark",
  subjectId: SUBJECT_ID,
  learningMode: "past_paper",
  delivery: "objective",
  status: "in_progress",
  mode: "practice",
  practiceSetup: null,
  startedAt: SERVER_NOW,
  expiresAt: EXPIRES_AT,
  serverNow: SERVER_NOW,
  submittedAt: null,
  paper: { paperId: "fixture-paper", title: "BECE Mathematics 2022 · Paper 1", year: 2022, paperType: "objective", durationMinutes: 60, instructions: null, questionCount: QUESTIONS.length },
  objectiveScore: null,
  maximumScore: null,
  percentage: null,
  questions: QUESTIONS,
};

const MOCK: MockSession = {
  attemptId: "fixture-mock-watermark",
  subjectId: SUBJECT_ID,
  mode: "mock",
  delivery: "objective",
  status: "in_progress",
  startedAt: SERVER_NOW,
  expiresAt: EXPIRES_AT,
  serverNow: SERVER_NOW,
  submittedAt: null,
  practiceSetup: { requestedCount: 3, actualCount: 3, availableCount: 3, untimed: false, questionType: "objective", feedbackMode: "end", durationMinutes: 60 },
  objectiveScore: null,
  maximumScore: null,
  percentage: null,
  questions: QUESTIONS.map((item) => ({ ...item })),
};
