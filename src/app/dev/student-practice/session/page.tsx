"use client";

import { notFound, useSearchParams } from "next/navigation";
import { Suspense, useMemo } from "react";

import { BrandLoadingFallback } from "@/components/feedback/brand-loading-fallback";
import { PracticeSessionView } from "@/components/student/practice/practice-session-view";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { PracticeSessionPayload } from "@/lib/student/practice/types";

function SessionInner() {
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

  if (!session) {
    return <p role="alert">Fixture session not found. Start again from setup.</p>;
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
      <PracticeSessionView
        subjectName="English Language"
        subjectHref="/dev/student-practice"
        initialSession={session}
        fixtureMode
      />
    </StudentShell>
  );
}

export default function DevStudentPracticeSessionPage() {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  return (
    <Suspense fallback={<BrandLoadingFallback />}>
      <SessionInner />
    </Suspense>
  );
}
