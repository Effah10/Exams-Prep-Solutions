import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentDashboardView } from "@/components/student/student-dashboard-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadStudentAccessSummary } from "@/lib/student/access-summary";
import {
  loadDashboardSubjects,
  loadLearningSummary,
  loadRecentActivity,
  resolveStudentStudyAction,
} from "@/lib/student/dashboard-data";
import { getStudentUnreadTicketCount } from "@/lib/support/ticket-queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentDashboard") };
}

export default async function StudentDashboardPage() {
  const { profile } = await requireStudent();
  const [summary, subjects, activity, unreadTicketCount, access] = await Promise.all([
    loadLearningSummary(profile.id),
    loadDashboardSubjects(profile.countryCode),
    loadRecentActivity(profile.id),
    getStudentUnreadTicketCount(),
    loadStudentAccessSummary(profile.id),
  ]);

  const hasPins = subjects.status === "ok" && subjects.mode === "pinned";
  const studyAction = await resolveStudentStudyAction(
    profile.id,
    profile.countryCode,
    hasPins,
    subjects.status === "ok" ? subjects.pinnedSlugs : [],
  );

  return (
    <StudentDashboardView
      profile={profile}
      studyAction={studyAction}
      summary={summary}
      subjects={subjects}
      activity={activity}
      access={access}
      unreadTicketCount={unreadTicketCount}
    />
  );
}
