import { notFound } from "next/navigation";

import { StudentPlanReviewView } from "@/components/student/student-plan-review-view";
import { StudentPlansView } from "@/components/student/student-plans-view";
import { StudentShell } from "@/components/student/student-shell";
import type { AuthProfile } from "@/lib/auth/types";
import type { StudentAccessSummaryResult } from "@/lib/student/access-summary";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

/**
 * Development-only Plans / review fixture.
 * ?view=review&plan=monthly — order review.
 * ?access=active|expired|error|none — current access status card.
 * ?view=review&account=error — checkout with an unavailable account email.
 */
export default async function StudentPlansDevPreview({
  searchParams,
}: {
  searchParams: Promise<{
    theme?: string;
    view?: string;
    plan?: string;
    access?: string;
    account?: string;
  }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";

  const profile: AuthProfile = {
    id: "fixture-plans",
    role: "student",
    fullName: "Ama Mensah",
    phone: null,
    countryCode: "GH",
    candidateType: "school",
    schoolName: "Fixture School",
    isActive: true,
    avatarPath: null,
  };

  const onboarding = {
    ...emptyOnboardingRecord(profile.id),
    invitationSeenAt: "2026-01-01T00:00:00.000Z",
    tourDismissedAt: "2026-01-01T00:00:00.000Z",
  };

  const access: StudentAccessSummaryResult =
    params.access === "error"
      ? { status: "error", code: "access_query_failed" }
      : params.access === "active"
        ? {
            status: "ok",
            access: {
              kind: "active",
              planName: "Monthly",
              planSlug: "monthly",
              expiresAt: "2026-12-31T00:00:00.000Z",
            },
          }
        : params.access === "expired"
          ? {
              status: "ok",
              access: {
                kind: "expired",
                planName: "Weekly",
                planSlug: "weekly",
                expiredAt: "2026-08-01T00:00:00.000Z",
              },
            }
          : { status: "ok", access: { kind: "none" } };

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={onboarding}
    >
      {params.view === "review" ? (
        <StudentPlanReviewView
          planSlug={params.plan}
          studentId={profile.id}
          account={{
            name: profile.fullName,
            email: params.account === "error" ? null : "ama.mensah@example.com",
          }}
        />
      ) : (
        <StudentPlansView access={access} />
      )}
    </StudentShell>
  );
}
