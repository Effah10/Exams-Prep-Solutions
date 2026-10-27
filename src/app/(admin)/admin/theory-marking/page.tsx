import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { TheoryMarkingQueue } from "@/components/admin/theory-marking/theory-marking-queue";
import { requireAdminPermission } from "@/lib/admin/access";
import { parseTheoryMarkingFilters } from "@/lib/admin/theory-marking";
import { loadTheoryAutoExceptions } from "@/lib/admin/theory-auto-actions";
import { loadTheoryMarkingQueue } from "@/lib/admin/theory-marking-queries";
import { adminRoutes } from "@/lib/constants/routes";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.theoryMarking");
  return { title: t("title") };
}

export default async function AdminTheoryMarkingPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireAdminPermission("assessments.mark");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const filters = parseTheoryMarkingFilters(await searchParams);
  const [queue, exceptions] = await Promise.all([loadTheoryMarkingQueue(filters), loadTheoryAutoExceptions()]);
  return <TheoryMarkingQueue queue={queue} filters={filters} basePath={adminRoutes.theoryMarking} exceptions={exceptions} />;
}
