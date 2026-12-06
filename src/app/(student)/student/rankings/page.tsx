import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentRankingsView } from "@/components/student/rankings/student-rankings-view";
import { requireStudent } from "@/lib/auth/require-student";
import { parseRankingQuery } from "@/lib/student/rankings/links";
import { loadRankingDemoBundle } from "@/lib/student/rankings/demo";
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
  searchParams: Promise<{ subject?: string; paper?: string; cohort?: string; page?: string; period?: string }>;
}) {
  await requireStudent();
  const query = parseRankingQuery(await searchParams);
  const [result, demo] = await Promise.all([loadRankingPage(query), loadRankingDemoBundle()]);
  return (
    <StudentRankingsView
      status={result.status}
      initial={result.status === "ok" ? result.data : null}
      query={query}
      demoEnabled={demo.enabled}
      demoEntries={demo.entries}
    />
  );
}
