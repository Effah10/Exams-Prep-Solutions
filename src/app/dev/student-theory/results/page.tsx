"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense, useSyncExternalStore } from "react";

import { StudentShell } from "@/components/student/student-shell";
import { TheoryResultsView } from "@/components/student/past-papers/theory-results-view";
import type { TheoryPastPaperSession, TheoryResponseMap } from "@/lib/student/past-papers/types";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

let cachedResponsesRaw = "";
let cachedResponses: Record<string, TheoryResponseMap> | null = null;

function storedResponses() {
  const raw = window.sessionStorage.getItem("eps-theory-fixture:fixture-theory") ?? "";
  if (raw === cachedResponsesRaw) return cachedResponses;
  cachedResponsesRaw = raw;
  if (!raw) {
    cachedResponses = null;
    return null;
  }
  try {
    cachedResponses = JSON.parse(raw) as Record<string, TheoryResponseMap>;
  } catch {
    cachedResponses = null;
  }
  return cachedResponses;
}

function ResultsInner() {
  const params = useSearchParams();
  const answered = Number(params.get("answered") ?? 1);
  const unanswered = Number(params.get("unanswered") ?? 1);
  const auto = params.get("state") === "auto";
  const marked = params.get("state") === "marked";
  const saved = useSyncExternalStore(() => () => {}, storedResponses, () => null);
  const session: TheoryPastPaperSession = {
    attemptId: "fixture-theory",
    subjectId: "44444444-4444-4444-8444-444444444444",
    learningMode: "past_paper",
    delivery: "theory",
    status: auto ? "auto_submitted" : "submitted",
    mode: "practice",
    startedAt: "2026-10-12T12:00:00.000Z",
    expiresAt: "2026-10-12T13:30:00.000Z",
    serverNow: "2026-10-12T12:40:00.000Z",
    submittedAt: "2026-10-12T12:40:00.000Z",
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
    counts: { answered, unanswered },
    assessment: marked
      ? {
          status: "marked",
          awarded: 14,
          maximum: 20,
          percentage: 70,
          assessedAt: "2026-10-13T09:15:00.000Z",
          resultLabel: "practicePaperPercentage",
          weightingMode: "unweighted",
          components: [],
          rawEarned: null,
          rawAttainable: null,
          rawPercentage: null,
        }
      : { status: "awaiting" },
    questions: [
      {
        attemptQuestionId: "q1",
        displayOrder: 0,
        flagged: false,
        responses: saved?.q1 ?? { "": { text: answered > 0 ? "Time management, reading, education, healthy living and practice." : "", revision: 1 } },
        result: marked ? { awarded: 7, maximum: 10, marks: { "": 7 }, comment: "Good range of points. Explain each one with an example to gain full marks." } : null,
        question: {
          questionId: "question-1",
          version: 1,
          questionType: "theory",
          questionText: "Discuss five ways by which an individual can promote the development of his or her capabilities.",
          sourceNumber: 1,
          marks: 10,
          nodes: [{ key: "", parentKey: null, label: null, prompt: "Discuss five ways.", marks: null, answerable: true, depth: 0, displayOrder: 1 }],
        },
      },
      {
        attemptQuestionId: "q2",
        displayOrder: 1,
        flagged: false,
        result: marked ? { awarded: 7, maximum: 10, marks: { "a/i": 2, "a/ii": 1, b: 4 }, comment: null } : null,
        responses: saved?.q2 ?? (unanswered > 0 && !marked ? {} : { "a/i": { text: "Shared values.", revision: 1 }, "a/ii": { text: "A national festival.", revision: 1 }, b: { text: "Obey the law and pay tax.", revision: 1 } }),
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
            { key: "b", parentKey: null, label: "b", prompt: "State two duties of a citizen.", marks: marked ? 6 : null, answerable: true, depth: 1, displayOrder: 2 },
          ],
        },
      },
    ],
  };
  const onboarding = {
    ...emptyOnboardingRecord("fixture-theory"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };
  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-theory" theme="light" onboarding={onboarding}>
      <TheoryResultsView session={session} subjectName="Social Studies" backHref="/dev/student-exams" />
    </StudentShell>
  );
}

export default function DevStudentTheoryResultsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <Suspense fallback={null}>
      <ResultsInner />
    </Suspense>
  );
}
