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
  searchParams: Promise<{ q?: string }>;
}) {
  const gate = await requireAdminPermission("rankings.moderate");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const query = ((await searchParams).q ?? "").trim();
  const [queue, demoEnabled] = await Promise.all([
    loadRankingModerationQueue(query),
    loadRankingDemoEnabledOnly(),
  ]);
  return (
    <AdminRankingsView
      status={queue.status}
      queue={queue.status === "ok" ? queue.data : null}
      query={query}
      demoEnabled={demoEnabled}
    />
  );
}
