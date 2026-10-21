"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { BrandLoadingFallback } from "@/components/feedback/brand-loading-fallback";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { StudentShell } from "@/components/student/student-shell";
import { createCelebrationDemoSession } from "@/lib/student/practice/celebration-demo-fixture";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

import { useFixtureSession } from "../use-fixture-session";

function ResultsInner() {
  const params = useSearchParams();
  const attemptId = params.get("attemptId");
  const theme = params.get("theme") === "dark" ? "dark" : "light";
  const forceCelebrate = params.get("celebrate") === "1";
  const holdCelebrate = params.get("hold") === "1";

  const stored = useFixtureSession(attemptId);
  const session = forceCelebrate && !attemptId ? createCelebrationDemoSession() : stored;

  if (!attemptId && !forceCelebrate) {
    notFound();
  }

  if (session === undefined) {
    return <BrandLoadingFallback />;
  }

  if (!session || session.status === "in_progress") {
    return <p role="alert">Fixture results are available after submit.</p>;
  }

  const onboarding = {
    ...emptyOnboardingRecord("fixture-practice"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };

  const subjectName = forceCelebrate && !attemptId ? "Social Studies" : "English Language";
  const watermarkName = forceCelebrate && !attemptId ? "Kwame Effah Adu" : "Ama Mensah";

  return (
    <StudentShell
      fullName={watermarkName}
      userId="fixture-practice"
      theme={theme}
      onboarding={onboarding}
    >
      <PracticeResultsView
        subjectName={subjectName}
        subjectHref="/dev/student-subjects?slug=english-language"
        practiseAgainHref={`/dev/student-practice${session.practiceSetup?.topicId ? `?topic=${session.practiceSetup.topicId}` : ""}`}
        subjectsHref="/dev/student-subjects"
        dashboardHref="/dev/student-dashboard"
        session={session}
        watermarkName={watermarkName}
        forceCelebrate={forceCelebrate}
        holdCelebrate={holdCelebrate}
      />
    </StudentShell>
  );
}

export default function DevStudentPracticeResultsPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return (
    <Suspense fallback={<BrandLoadingFallback />}>
      <ResultsInner />
    </Suspense>
  );
}
