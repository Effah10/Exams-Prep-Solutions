import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminRankingsView } from "@/components/admin/rankings/admin-rankings-view";
import { requireAdminPermission } from "@/lib/admin/access";
import { loadAdminPracticeLeague } from "@/lib/admin/practice-league-queries";
import { loadRankingModerationQueue } from "@/lib/admin/ranking-queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminRankings"), robots: { index: false, follow: false } };
}

export default async function AdminRankingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireAdminPermission("rankings.moderate");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const params = await searchParams;
  const value = (key: string) => typeof params[key] === "string" ? params[key].trim().slice(0, 100) : "";
  const filters = { q: value("q"), subject: value("subject"), paper: value("paper"), visibility: value("visibility"), submission: value("submission") };
  const page = Math.max(1, Math.min(1000000, Number.parseInt(value("page"), 10) || 1));
  const [queue, league] = await Promise.all([
    loadRankingModerationQueue(filters, page),
    loadAdminPracticeLeague(),
  ]);
  return (
    <AdminRankingsView
      status={queue.status}
      queue={queue.status === "ok" ? queue.data : null}
      filters={filters}
      page={page}
      league={league}
    />
  );
}
