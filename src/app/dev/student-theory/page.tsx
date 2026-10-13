"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { StudentShell } from "@/components/student/student-shell";
import { TheoryPastPaperSessionView } from "@/components/student/past-papers/theory-past-paper-session-view";
import type { TheoryPastPaperSession } from "@/lib/student/past-papers/types";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

const session: TheoryPastPaperSession = {
  attemptId: "fixture-theory",
  subjectId: "44444444-4444-4444-8444-444444444444",
  learningMode: "past_paper",
  delivery: "theory",
  status: "in_progress",
  mode: "practice",
  startedAt: "2026-10-12T12:00:00.000Z",
  expiresAt: "2026-10-12T13:30:00.000Z",
  serverNow: "2026-10-12T12:00:00.000Z",
  submittedAt: null,
  paper: {
    paperId: "paper-theory",
    title: "Social Studies · 2022 · Theory",
    year: 2022,
    paperType: "theory",
    durationMinutes: 90,
    instructions: null,
    questionCount: 2,
    questionSelectionRule: "answer_all",
    questionSelectionConfig: null,
    expectedQuestionCount: 2,
  },
  objectiveScore: null,
  maximumScore: null,
  percentage: null,
  counts: { answered: 0, unanswered: 2 },
  questions: [
    {
      attemptQuestionId: "q1",
      displayOrder: 0,
      flagged: false,
      responses: {},
      question: {
        questionId: "question-1",
        version: 1,
        questionType: "theory",
        questionText: "Discuss five ways by which an individual can promote the development of his or her capabilities.",
        sourceNumber: 1,
        marks: 10,
        nodes: [{ key: "", parentKey: null, label: null, prompt: "Discuss five ways by which an individual can promote the development of his or her capabilities.", marks: null, answerable: true, depth: 0, displayOrder: 1 }],
      },
    },
    {
      attemptQuestionId: "q2",
      displayOrder: 1,
      flagged: false,
      responses: {},
      question: {
        questionId: "question-2",
        version: 1,
        questionType: "theory",
        questionText: "Explain the concept national identity.",
        sourceNumber: 2,
        marks: null,
        nodes: [
          { key: "a", parentKey: null, label: "a", prompt: "Explain these features.", marks: null, answerable: false, depth: 1, displayOrder: 1 },
          { key: "a/i", parentKey: "a", label: "i", prompt: "State one feature of national identity.", marks: 2, answerable: true, depth: 2, displayOrder: 1 },
          { key: "a/ii", parentKey: "a", label: "ii", prompt: "Give one example.", marks: 2, answerable: true, depth: 2, displayOrder: 2 },
          { key: "b", parentKey: null, label: "b", prompt: "State two duties of a citizen.", marks: null, answerable: true, depth: 1, displayOrder: 2 },
        ],
      },
    },
  ],
};

function simpleQuestion(number: number): TheoryPastPaperSession["questions"][number] {
  return {
    attemptQuestionId: `q${number}`,
    displayOrder: number - 1,
    flagged: false,
    included: false,
    required: false,
    responses: {},
    question: {
      questionId: `question-${number}`,
      version: 1,
      questionType: "theory",
      questionText: `Theory question ${number}.`,
      sourceNumber: number,
      marks: number === 1 ? 10 : null,
      nodes: [{ key: "", parentKey: null, label: null, prompt: `Theory question ${number}.`, marks: null, answerable: true, depth: 0, displayOrder: 1 }],
    },
  };
}

function fixtureSession(rule: string | null): TheoryPastPaperSession {
  if (rule !== "any" && rule !== "required") return session;
  const questions = [1, 2, 3, 4, 5].map(simpleQuestion);
  if (rule === "required") {
    questions[0] = { ...questions[0], included: true, required: true };
  }
  return {
    ...session,
    paper: {
      ...session.paper,
      questionCount: 5,
      expectedQuestionCount: 5,
      questionSelectionRule: rule === "any" ? "answer_any" : "required_plus_any",
      questionSelectionConfig: rule === "any"
        ? { count: 2, questionCount: 5 }
        : { requiredQuestionIds: ["question-1"], additionalCount: 1, questionCount: 5 },
    },
    counts: { answered: 0, unanswered: rule === "required" ? 1 : 0 },
    questions,
  };
}

function TheoryFixture() {
  const rule = useSearchParams().get("rule");
  const onboarding = {
    ...emptyOnboardingRecord("fixture-theory"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };
  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-theory" theme="light" onboarding={onboarding}>
      <TheoryPastPaperSessionView initialSession={fixtureSession(rule)} subjectName="Social Studies" subjectHref="/dev/student-exams" fixtureMode watermarkName="Ama Mensah" />
    </StudentShell>
  );
}

export default function DevStudentTheoryPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return <Suspense fallback={null}><TheoryFixture /></Suspense>;
}
