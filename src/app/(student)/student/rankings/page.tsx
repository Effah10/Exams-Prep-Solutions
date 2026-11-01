import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentRankingsView } from "@/components/student/rankings/student-rankings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadMotivationSummary } from "@/lib/student/motivation/queries";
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
  searchParams: Promise<{ subject?: string; paper?: string; cohort?: string; page?: string }>;
}) {
  await requireStudent();
  const query = parseRankingQuery(await searchParams);
  const [result, motivation] = await Promise.all([loadRankingPage(query), loadMotivationSummary()]);
  return (
    <StudentRankingsView
      status={result.status}
      initial={result.status === "ok" ? result.data : null}
      query={query}
      motivation={motivation.status === "ok" ? motivation.data : null}
    />
  );
}
