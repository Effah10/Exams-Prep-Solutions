import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { StudentSettingsView } from "@/components/student/student-settings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadCachedStudentAvatarPath } from "@/lib/student/avatar/storage";
import { loadStudentMobileNav } from "@/lib/student/mobile-nav-queries";
import { STUDENT_THEME_COOKIE, parseStudentTheme } from "@/lib/student/theme";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("settings") };
}

export default async function StudentSettingsPage() {
  const { profile, user } = await requireStudent();
  const store = await cookies();
  const theme = parseStudentTheme(store.get(STUDENT_THEME_COOKIE)?.value);
  const [avatarLookup, mobileNav] = await Promise.all([
    loadCachedStudentAvatarPath(profile.id),
    loadStudentMobileNav(profile.id),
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
      />
    </Suspense>
  );
}
