import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminRankingsView } from "@/components/admin/rankings/admin-rankings-view";
import { requireAdminPermission } from "@/lib/admin/access";
import { loadRankingModerationQueue } from "@/lib/admin/ranking-queries";
import { loadRankingDemoEnabledOnly } from "@/lib/student/rankings/demo";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminRankings"), robots: { index: false, follow: false } };
}

export default async function AdminRankingsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; page?: string }>;
}) {
  const gate = await requireAdminPermission("rankings.moderate");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const params = await searchParams;
  const query = typeof params.q === "string" ? params.q.trim() : "";
  const page = Math.max(1, Math.min(51, Number.parseInt(params.page ?? "1", 10) || 1));
  const [queue, demoEnabled] = await Promise.all([
    loadRankingModerationQueue(query, page),
    loadRankingDemoEnabledOnly(),
  ]);
  return (
    <AdminRankingsView
      status={queue.status}
      queue={queue.status === "ok" ? queue.data : null}
      query={query}
      page={page}
      demoEnabled={demoEnabled}
    />
  );
}
