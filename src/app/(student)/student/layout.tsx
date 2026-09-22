import type { ReactNode } from "react";
import { cookies } from "next/headers";

import { StudentShell } from "@/components/student/student-shell";
import { requireStudent } from "@/lib/auth/require-student";
import { resolveStudentAvatarPresentation } from "@/lib/student/avatar/storage";
import { loadStudentOnboarding } from "@/lib/student/onboarding-queries";
import { STUDENT_THEME_COOKIE, parseStudentTheme } from "@/lib/student/theme";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export default async function StudentLayout({ children }: { children: ReactNode }) {
  const { profile } = await requireStudent();
  const store = await cookies();
  const theme = parseStudentTheme(store.get(STUDENT_THEME_COOKIE)?.value);
  const onboarding = await loadStudentOnboarding(profile.id);
  const supabase = await createSupabaseServerClient();
  const avatar = await resolveStudentAvatarPresentation(supabase, profile.id);

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={onboarding}
      avatarUrl={avatar.url}
    >
      {children}
    </StudentShell>
  );
}
