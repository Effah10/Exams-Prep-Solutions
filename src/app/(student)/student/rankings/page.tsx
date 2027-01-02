import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentRankingsView } from "@/components/student/rankings/student-rankings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadPracticeLeague } from "@/lib/student/league/queries";
import { parseRankingQuery } from "@/lib/student/rankings/links";
import { loadRankingPage } from "@/lib/student/rankings/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return {
    title: t("studentRankings"),
    robots: { index: false, follow: false },
  };
}

export default async function StudentRankingsPage({
  searchParams,
}: {
  searchParams: Promise<{ subject?: string; paper?: string; cohort?: string; page?: string; period?: string; view?: string }>;
}) {
  await requireStudent();
  const params = await searchParams;
  const query = parseRankingQuery(params);
  const [result, league] = await Promise.all([loadRankingPage(query), loadPracticeLeague()]);
  // A link to a paper opens that paper's ranking; anything else starts with the league.
  const exams = params.view === "exams" || (params.view !== "league" && Boolean(query.subject || query.paper));
  return (
    <StudentRankingsView
      status={result.status}
      initial={result.status === "ok" ? result.data : null}
      query={query}
      league={league}
      view={exams ? "exams" : "league"}
    />
  );
}
