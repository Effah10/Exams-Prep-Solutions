import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentDashboardView } from "@/components/student/student-dashboard-view";
import { requireStudent } from "@/lib/auth/require-student";
import { paystackEnvironment } from "@/lib/billing/paystack-config";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { loadStudentAccessSummary } from "@/lib/student/access-summary";
import {
  loadDashboardSubjects,
  loadLearningSummary,
  loadRecentActivity,
  resolveStudentStudyAction,
} from "@/lib/student/dashboard-data";
import { rankingHref } from "@/lib/student/rankings/links";
import { loadRankingPage, loadRankingSummary } from "@/lib/student/rankings/queries";
import { loadMotivationSummary } from "@/lib/student/motivation/queries";
import { getStudentUnreadTicketCount } from "@/lib/support/ticket-queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentDashboard") };
}

export default async function StudentDashboardPage() {
  const { profile } = await requireStudent();
  const testing = paystackEnvironment() === "test" && await isApprovedBillingTester(profile.id);
  const [summary, subjects, activity, unreadTicketCount, access, ranking, motivation] = await Promise.all([
    loadLearningSummary(profile.id),
    loadDashboardSubjects(profile.countryCode),
    loadRecentActivity(profile.id),
    getStudentUnreadTicketCount(),
    loadStudentAccessSummary(profile.id, testing),
    loadRankingSummary(),
    loadMotivationSummary(),
  ]);

  const hasPins = subjects.status === "ok" && subjects.mode === "pinned";
  const studyAction = await resolveStudentStudyAction(
    profile.id,
    profile.countryCode,
    hasPins,
    subjects.status === "ok" ? subjects.pinnedSlugs : [],
  );

  const rankingData = ranking.status === "ok" ? ranking.data : null;
  const preferred =
    rankingData?.recent ??
    rankingData?.papers[0] ??
    null;
  const boardResult = preferred
    ? await loadRankingPage({
        subject: preferred.subjectSlug,
        paper: preferred.paperId,
        cohort: preferred.cohortId,
        period: "week",
        page: 1,
      })
    : await loadRankingPage({ subject: "", paper: "", cohort: "", period: "week", page: 1 });
  const board = boardResult.status === "ok" ? boardResult.data.board : null;
  const openHref = board
    ? rankingHref({
        subject: board.subjectSlug,
        paper: board.paperId,
        cohort: board.cohortId ?? undefined,
      })
    : preferred
      ? rankingHref({
          subject: preferred.subjectSlug,
          paper: preferred.paperId,
          cohort: preferred.cohortId,
        })
      : undefined;

  return (
    <StudentDashboardView
      profile={profile}
      studyAction={studyAction}
      summary={summary}
      subjects={subjects}
      activity={activity}
      access={access}
      unreadTicketCount={unreadTicketCount}
      ranking={rankingData}
      rankingBoard={board}
      rankingHref={openHref}
      motivation={motivation.status === "ok" ? motivation.data : null}
    />
  );
}
