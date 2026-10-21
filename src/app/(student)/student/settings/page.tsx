import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { StudentSettingsView } from "@/components/student/student-settings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadCachedStudentAvatarPath } from "@/lib/student/avatar/storage";
import { loadStudentMobileNav } from "@/lib/student/mobile-nav-queries";
import { loadRankingParticipation } from "@/lib/student/rankings/queries";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { STUDENT_THEME_COOKIE, parseStudentTheme } from "@/lib/student/theme";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("settings") };
}

export default async function StudentSettingsPage() {
  const { profile, user } = await requireStudent();
  const store = await cookies();
  const theme = parseStudentTheme(store.get(STUDENT_THEME_COOKIE)?.value);
  const [avatarLookup, mobileNav, rankingParticipation, studyTimezone] = await Promise.all([
    loadCachedStudentAvatarPath(profile.id),
    loadStudentMobileNav(profile.id),
    loadRankingParticipation(),
    loadStudyTimezone(profile.id),
  ]);
  const avatarReady = avatarLookup.status === "ready";
  const avatarPath = avatarReady ? avatarLookup.path : null;
  const avatarUrl = avatarPath ? "/api/student/avatar" : null;

  return (
    <Suspense fallback={null}>
      <StudentSettingsView
        profile={profile}
        email={user.email ?? ""}
        emailVerified={Boolean(user.email_confirmed_at)}
        theme={theme}
        avatarUrl={avatarUrl}
        avatarPath={avatarPath}
        avatarReady={avatarReady}
        mobileNav={mobileNav}
        rankingParticipation={rankingParticipation}
        studyTimezone={studyTimezone}
      />
    </Suspense>
  );
}

async function loadStudyTimezone(studentId: string) {
  try {
    const supabase = await createSupabaseServerClient();
    const { data, error } = await supabase
      .from("profiles")
      .select("study_timezone")
      .eq("id", studentId)
      .maybeSingle();
    if (error || !data) return null;
    const value = (data as { study_timezone?: string | null }).study_timezone;
    return typeof value === "string" && value.trim() ? value : null;
  } catch {
    return null;
  }
}
