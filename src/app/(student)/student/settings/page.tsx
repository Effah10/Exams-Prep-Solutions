import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { BrandLoadingFallback } from "@/components/feedback/brand-loading-fallback";
import { StudentSettingsView } from "@/components/student/student-settings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { resolveStudentAvatarPresentation } from "@/lib/student/avatar/storage";
import { STUDENT_THEME_COOKIE, parseStudentTheme } from "@/lib/student/theme";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("settings") };
}

export default async function StudentSettingsPage() {
  const { profile, user } = await requireStudent();
  const store = await cookies();
  const theme = parseStudentTheme(store.get(STUDENT_THEME_COOKIE)?.value);
  const supabase = await createSupabaseServerClient();
  const avatar = await resolveStudentAvatarPresentation(supabase, profile.id);

  return (
    <Suspense fallback={<BrandLoadingFallback />}>
      <StudentSettingsView
        profile={profile}
        email={user.email ?? ""}
        emailVerified={Boolean(user.email_confirmed_at)}
        theme={theme}
        avatarUrl={avatar.url}
        avatarPath={avatar.path}
        avatarReady={avatar.ready}
      />
    </Suspense>
  );
}
