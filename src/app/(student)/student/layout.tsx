import type { ReactNode } from "react";
import { cache } from "react";
import { cookies } from "next/headers";

import { StudentShell } from "@/components/student/student-shell";
import { requireStudent } from "@/lib/auth/require-student";
import { parseStudentTutorPilot, studentTutorPilotAllows } from "@/lib/tutor/student/access";
import { loadCachedStudentAvatarPath } from "@/lib/student/avatar/storage";
import { loadStudentMobileNav } from "@/lib/student/mobile-nav-queries";
import { loadStudentOnboarding } from "@/lib/student/onboarding-queries";
import { getStudentUnreadResultCount } from "@/lib/student/results/unread-queries";
import { getStudentUnreadTicketCount } from "@/lib/support/ticket-queries";
import { STUDENT_THEME_COOKIE, parseStudentTheme } from "@/lib/student/theme";

export const dynamic = "force-dynamic";

const loadStudentShellData = cache(async () => {
  const { profile } = await requireStudent();
  const store = await cookies();
  const theme = parseStudentTheme(store.get(STUDENT_THEME_COOKIE)?.value);

  // Avatar signed URLs are resolved via /api/student/avatar so Storage latency
  // does not block shell/HTML for every navigation.
  const [onboarding, avatarLookup, unreadTicketCount, unreadResultCount, mobileNav] = await Promise.all([
    loadStudentOnboarding(profile.id),
    loadCachedStudentAvatarPath(profile.id),
    getStudentUnreadTicketCount(),
    getStudentUnreadResultCount(),
    loadStudentMobileNav(profile.id),
  ]);

  const hasAvatar = avatarLookup.status === "ready" && Boolean(avatarLookup.path);

  return {
    profile,
    theme,
    onboarding,
    avatarUrl: hasAvatar ? "/api/student/avatar" : null,
    unreadTicketCount,
    unreadResultCount,
    bottomNav: mobileNav,
  };
});

export default async function StudentLayout({ children }: { children: ReactNode }) {
  const { profile, theme, onboarding, avatarUrl, unreadTicketCount, unreadResultCount, bottomNav } = await loadStudentShellData();
  const tutorIncluded = studentTutorPilotAllows(parseStudentTutorPilot(process.env), profile.id);

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={onboarding}
      avatarUrl={avatarUrl}
      unreadTicketCount={unreadTicketCount}
      unreadResultCount={unreadResultCount}
      bottomNav={bottomNav}
      tutorIncluded={tutorIncluded}
    >
      {children}
    </StudentShell>
  );
}
