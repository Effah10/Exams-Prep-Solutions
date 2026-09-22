"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";

import { BrandLoadingFallback } from "@/components/feedback/brand-loading-fallback";
import { PracticeResultsView } from "@/components/student/practice/practice-results-view";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { PracticeSessionPayload } from "@/lib/student/practice/types";

function ResultsInner() {
  const params = useSearchParams();
  const attemptId = params.get("attemptId");
  const theme = params.get("theme") === "dark" ? "dark" : "light";

  const session = useMemo(() => {
    if (!attemptId || typeof window === "undefined") {
      return null;
    }
    const raw = sessionStorage.getItem(`eps-fixture-practice:${attemptId}`);
    if (!raw) {
      return null;
    }
    return JSON.parse(raw) as PracticeSessionPayload;
  }, [attemptId]);

  if (!attemptId) {
    notFound();
  }

  if (!session || session.status === "in_progress") {
    return <p role="alert">Fixture results are available after submit.</p>;
  }

  const onboarding = {
    ...emptyOnboardingRecord("fixture-practice"),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };

  return (
    <StudentShell
      fullName="Ama Mensah"
      userId="fixture-practice"
      theme={theme}
      onboarding={onboarding}
    >
      <PracticeResultsView
        subjectName="English Language"
        subjectHref="/dev/student-subjects?slug=english-language"
        session={session}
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
