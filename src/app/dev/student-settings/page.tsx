import { Suspense } from "react";
import { notFound } from "next/navigation";

import { BrandLoadingFallback } from "@/components/feedback/brand-loading-fallback";
import { StudentSettingsView } from "@/components/student/student-settings-view";
import { StudentShell } from "@/components/student/student-shell";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import type { AuthProfile } from "@/lib/auth/types";

/**
 * Development-only Profile & Settings fixture (no auth, no email send).
 * Password reset and avatar upload still require a live session — use the real route to test them.
 */
export default async function StudentSettingsDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; tab?: string }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";

  const profile: AuthProfile = {
    id: "00000000-0000-4000-8000-000000000001",
    role: "student",
    fullName: "Ama Mensah",
    phone: "+233241234567",
    countryCode: "GH",
    candidateType: "school",
    schoolName: "Achimota Senior High School",
    isActive: true,
    avatarPath: null,
  };

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={emptyOnboardingRecord(profile.id)}
      avatarUrl={null}
    >
      <Suspense fallback={<BrandLoadingFallback />}>
        <StudentSettingsView
          profile={profile}
          email="ama.mensah@example.test"
          emailVerified
          theme={theme}
          avatarUrl={null}
          avatarPath={null}
          avatarReady
        />
      </Suspense>
    </StudentShell>
  );
}
