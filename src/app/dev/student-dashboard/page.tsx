import { notFound } from "next/navigation";

import { FixtureTourStarter } from "@/components/student/tour/fixture-tour-starter";
import { StudentDashboardView } from "@/components/student/student-dashboard-view";
import { StudentShell } from "@/components/student/student-shell";
import type { AuthProfile } from "@/lib/auth/types";
import { resolveStudyAction } from "@/lib/student/dashboard-data";
import { buildPublicCatalogue } from "@/lib/content/public-subject-display";
import { publicRoutes } from "@/lib/constants/routes";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

/**
 * Development-only visual fixture for the student shell and dashboard.
 * Does not create accounts, send email, or alter requireStudent.
 * Use ?tour=welcome to open the invitation, or ?tour=1 to start the spotlight tour.
 */
export default async function StudentDashboardDevPreview({
  searchParams,
}: {
  searchParams: Promise<{ theme?: string; activity?: string; tour?: string; unread?: string }>;
}) {
  if (process.env.NODE_ENV === "production") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const showActivity = params.activity === "1";
  const tourParam = params.tour;

  const profile: AuthProfile = {
    id: tourParam === "welcome" ? "fixture-student-welcome" : "fixture-student",
    role: "student",
    fullName: "Ama Mensah",
    phone: null,
    countryCode: "GH",
    candidateType: "school",
    schoolName: "Fixture School",
    isActive: true,
    avatarPath: null,
  };

  const subjects = buildPublicCatalogue([]).filter((subject) => subject.isCore).slice(0, 4);

  const onboarding =
    tourParam === "welcome"
      ? emptyOnboardingRecord(profile.id)
      : {
          ...emptyOnboardingRecord(profile.id),
          invitationSeenAt: "2026-01-01T00:00:00.000Z",
          tourDismissedAt: "2026-01-01T00:00:00.000Z",
        };

  const unreadTicketCount = params.unread === "0" ? 0 : 2;

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={onboarding}
      studyActionKind="explore"
      unreadTicketCount={unreadTicketCount}
    >
      <StudentDashboardView
        profile={profile}
        studyAction={resolveStudyAction()}
        unreadTicketCount={unreadTicketCount}
        summary={{
          status: "ok",
          summary: {
            completedSessions: showActivity ? 3 : 0,
            questionsAnswered: showActivity ? 42 : 0,
            averageScore: showActivity ? 78 : null,
          },
        }}
        subjects={{
          status: "ok",
          countryCode: "GH",
          catalogueSource: "ghana-wassce",
          subjects,
          viewAllHref: publicRoutes.subjects,
        }}
        activity={
          showActivity
            ? {
                status: "ok",
                items: [
                  {
                    id: "1",
                    subjectName: "Mathematics (Core)",
                    mode: "practice",
                    submittedAt: "2026-09-18T10:00:00.000Z",
                    percentage: 82,
                    href: "/student/practice/1/results",
                  },
                ],
              }
            : { status: "ok", items: [] }
        }
      />
      {tourParam === "1" || tourParam === "2" ? <FixtureTourStarter /> : null}
    </StudentShell>
  );
}
