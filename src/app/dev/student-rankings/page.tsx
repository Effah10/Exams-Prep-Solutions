import { notFound } from "next/navigation";

import { StudentRankingsView } from "@/components/student/rankings/student-rankings-view";
import { StudentShell } from "@/components/student/student-shell";
import { parseRankingQuery } from "@/lib/student/rankings/links";
import { FIXTURE_LEAGUE } from "./league-fixture";
import { emptyOnboardingRecord } from "@/lib/student/tours/dashboard-tour";

import {
  FIXTURE_BOARDS,
  FIXTURE_SOCIAL_PAPER,
  fixtureEmptyRankingPage,
  fixtureRankingPage,
} from "./fixture";

/** Visual fixture only. It does not read attempts, scores, or the live database. */
export default async function StudentRankingsFixture({
  searchParams,
}: {
  searchParams: Promise<{
    subject?: string;
    paper?: string;
    cohort?: string;
    page?: string;
    period?: string;
    theme?: string;
    empty?: string;
    league?: string;
    view?: string;
  }>;
}) {
  if (process.env.NODE_ENV === "production" && process.env.EPS_ALLOW_DEV_FIXTURES !== "1") notFound();
  const params = await searchParams;
  const empty = params.empty === "1";
  const query = parseRankingQuery({
    subject: params.subject ?? (empty ? "" : "social-studies"),
    paper: params.paper ?? (empty ? "" : FIXTURE_SOCIAL_PAPER),
    cohort: params.cohort ?? (empty ? "" : "cohort-social"),
    page: params.page,
    period: params.period,
  });
  const initial = empty ? fixtureEmptyRankingPage() : fixtureRankingPage(query.paper, query.cohort);
  return (
    <StudentShell
      fullName="Kwame Effah Adu"
      userId="fixture-student"
      theme={params.theme === "dark" ? "dark" : "light"}
      onboarding={{
        ...emptyOnboardingRecord("fixture-student"),
        invitationSeenAt: "2026-01-01T00:00:00.000Z",
        tourDismissedAt: "2026-01-01T00:00:00.000Z",
      }}
      studyActionKind="explore"
    >
      <StudentRankingsView
        status="ok"
        initial={initial}
        query={query}
        fixture
        league={params.league === "off" ? null : FIXTURE_LEAGUE}
        view={params.view === "exams" ? "exams" : "league"}
        fixtureBoards={empty ? {} : FIXTURE_BOARDS}
      />
    </StudentShell>
  );
}
