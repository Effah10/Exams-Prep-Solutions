import { notFound } from "next/navigation";

import { FixtureTourStarter } from "@/components/student/tour/fixture-tour-starter";
import { StudentDashboardView } from "@/components/student/student-dashboard-view";
import { StudentShell } from "@/components/student/student-shell";
import type { AuthProfile } from "@/lib/auth/types";
import { rankPracticeCandidates, resolveStudyAction } from "@/lib/student/dashboard-study-action";
import { buildPublicCatalogue } from "@/lib/content/public-subject-display";
import { studentRoutes } from "@/lib/constants/routes";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";
import {
  FIXTURE_BOARDS,
  FIXTURE_RANKING_SUMMARY,
  FIXTURE_SOCIAL_PAPER,
} from "@/app/dev/student-rankings/fixture";
import { FIXTURE_LEAGUE } from "@/app/dev/student-rankings/league-fixture";
import { FIXTURE_MOTIVATION, FIXTURE_MOTIVATION_EMPTY } from "./motivation-fixture";

/** Eligible objective questions per subject; Mathematics is pinned first but has none. */
const FIXTURE_ELIGIBLE: Record<string, number> = { "english-language": 12, biology: 3 };

/**
 * Development-only visual fixture for the student shell and dashboard.
 * ?practice=none (no eligible practice anywhere) or ?practice=error (lookup failed).
 * Does not create accounts, send email, or alter requireStudent.
 * Use ?tour=welcome to open the invitation, or ?tour=1 to start the spotlight tour.
 */
export default async function StudentDashboardDevPreview({
  searchParams,
}: {
  searchParams: Promise<{
    theme?: string; league?: string;
    activity?: string;
    tour?: string;
    unread?: string;
    pins?: string;
    access?: string;
    resume?: string;
    practice?: string;
    motivation?: string;
  }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") {
    notFound();
  }

  const params = await searchParams;
  const theme = params.theme === "dark" ? "dark" : "light";
  const showActivity = params.activity === "1";
  const tourParam = params.tour;
  const showPins = params.pins === "1";
  const accessMode =
    params.access === "active"
      ? "active"
      : params.access === "error"
        ? "error"
        : params.access === "expired"
          ? "expired"
          : "none";
  const showResume = params.resume === "1";

  const profile: AuthProfile = {
    id: tourParam === "welcome" ? "fixture-student-welcome" : "fixture-student",
    role: "student",
    fullName: "Kwame Effah Adu",
    phone: null,
    countryCode: "GH",
    candidateType: "school",
    schoolName: "Fixture School",
    isActive: true,
    avatarPath: null,
  };

  const catalogue = buildPublicCatalogue([]);
  const coreSubjects = catalogue.filter((subject) => subject.isCore).slice(0, 4);
  const pinnedSubjects = ["mathematics", "english-language", "biology", "economics"]
    .map((slug) => catalogue.find((subject) => subject.slug === slug))
    .filter((subject) => subject !== undefined);

  const onboarding =
    tourParam === "welcome"
      ? emptyOnboardingRecord(profile.id)
      : {
          ...emptyOnboardingRecord(profile.id),
          invitationSeenAt: "2026-01-01T00:00:00.000Z",
          tourDismissedAt: "2026-01-01T00:00:00.000Z",
        };

  const unreadTicketCount = params.unread === "0" ? 0 : 2;

  const studyAction = showResume
    ? {
        kind: "resume" as const,
        href: "/student/practice/fixture-attempt",
        subjectName: "Mathematics (Core)",
        labelKey: "continuePractice" as const,
      }
    : resolveStudyAction(
        showPins,
        params.practice === "error"
          ? { status: "error" }
          : {
              status: "ok",
              candidates:
                params.practice === "none"
                  ? []
                  : rankPracticeCandidates(
                      catalogue.map((subject, order) => ({
                        slug: subject.slug,
                        copyKey: subject.copyKey,
                        available: FIXTURE_ELIGIBLE[subject.slug] ?? 0,
                        pinned: showPins && pinnedSubjects.some((pin) => pin.slug === subject.slug),
                        order,
                      })),
                    ),
            },
      );

  return (
    <StudentShell
      fullName={profile.fullName}
      userId={profile.id}
      theme={theme}
      onboarding={onboarding}
      studyActionKind={showResume ? "resume" : "explore"}
      unreadTicketCount={unreadTicketCount}
    >
      <StudentDashboardView
        league={params.league === "off" ? null : FIXTURE_LEAGUE}
        profile={profile}
        studyAction={studyAction}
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
          subjects: showPins ? pinnedSubjects : coreSubjects,
          mode: showPins ? "pinned" : "suggestions",
          pinnedSlugs: showPins ? pinnedSubjects.map((subject) => subject.slug) : [],
          viewAllHref: studentRoutes.subjects,
        }}
        access={
          accessMode === "error"
            ? { status: "error", code: "access_query_failed" }
            : accessMode === "active"
              ? {
                  status: "ok",
                  access: {
                    kind: "active",
                    planName: "Monthly",
                    planSlug: "monthly",
                    expiresAt: "2026-12-31T00:00:00.000Z",
                  },
                }
              : accessMode === "expired"
                ? {
                    status: "ok",
                    access: {
                      kind: "expired",
                      planName: "Weekly",
                      planSlug: "weekly",
                      expiredAt: "2026-08-01T00:00:00.000Z",
                    },
                  }
                : { status: "ok", access: { kind: "none" } }
        }
        ranking={FIXTURE_RANKING_SUMMARY}
        rankingBoard={FIXTURE_BOARDS[FIXTURE_SOCIAL_PAPER]}
        rankingHref="/dev/student-rankings?subject=social-studies&paper=paper-social&cohort=cohort-social"
        motivation={params.motivation === "0" ? FIXTURE_MOTIVATION_EMPTY : FIXTURE_MOTIVATION}
        activity={
          showActivity
            ? {
                status: "ok",
                items: [
                  {
                    id: "1",
                    subjectName: "Social Studies",
                    mode: "past_paper",
                    submittedAt: "2026-10-17T10:00:00.000Z",
                    percentage: 78,
                    href: "/student/past-papers/1/results",
                  },
                  {
                    id: "2",
                    subjectName: "Mathematics",
                    mode: "practice",
                    submittedAt: "2026-10-16T16:00:00.000Z",
                    percentage: 72,
                    href: "/student/practice/2/results",
                  },
                  {
                    id: "3",
                    subjectName: "English Language",
                    mode: "mock",
                    submittedAt: "2026-10-15T09:00:00.000Z",
                    percentage: 84,
                    href: "/student/mock/3/results",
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
