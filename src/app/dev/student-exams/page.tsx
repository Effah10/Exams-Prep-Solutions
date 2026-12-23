"use client";

import { notFound } from "next/navigation";

import { StudentShell } from "@/components/student/student-shell";
import { StudentExamsView } from "@/components/student/past-papers/student-exams-view";
import { buildExamCataloguePage, parseExamCatalogueQuery } from "@/lib/student/past-papers/exam-catalogue-page";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

const query = parseExamCatalogueQuery({});

const papers = [
  {
    id: "objective-paper",
    title: "Social Studies · 2021 · Objective",
    year: 2021,
    paperType: "objective",
    paperNumber: "1",
    durationMinutes: 50,
    instructions: null,
    questionCount: 50,
    answerCount: 50,
    totalMarks: 50,
    startable: true,
    reason: null,
    subjectId: "44444444-4444-4444-8444-444444444444",
    subjectName: "Social Studies",
    subjectSlug: "social-studies",
    resumeAttemptId: null,
    session: "may_june",
  },
  {
    id: "theory-paper",
    title: "Social Studies · 2022 · Theory",
    year: 2022,
    paperType: "theory",
    paperNumber: "2",
    durationMinutes: 90,
    instructions: null,
    questionCount: 10,
    answerCount: 4,
    totalMarks: 40,
    startable: true,
    reason: null,
    subjectId: "44444444-4444-4444-8444-444444444444",
    subjectName: "Social Studies",
    subjectSlug: "social-studies",
    resumeAttemptId: null,
    session: "nov_dec",
  },
];

export default function DevStudentExamsPage() {
  if (process.env.NODE_ENV === "production") notFound();
  const onboarding = {
    ...emptyOnboardingRecord("fixture-exams"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };
  return (
    <StudentShell fullName="Ama Mensah" userId="fixture-exams" theme="light" onboarding={onboarding}>
      <StudentExamsView
        catalogue={{ status: "ok", entitled: true, ...buildExamCataloguePage(papers, [], query) }}
        query={query}
      />
    </StudentShell>
  );
}
