import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { adminContentRoutes } from "@/components/admin/content/content-routes";
import { SubjectsListView } from "@/components/admin/content/subject-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { setSubjectStatusAction } from "@/lib/content/manage-actions";
import { availableCatalogueEntries, filterSubjects, parseSubjectFilters } from "@/lib/content/manage-rules";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminSubjects") };
}

export default async function AdminSubjectsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const [params, result] = await Promise.all([searchParams, listManageSubjects()]);
  const rows = result.ok ? result.data : null;
  const filters = parseSubjectFilters(params);

  return (
    <SubjectsListView
      rows={rows}
      filtered={rows ? filterSubjects(rows, filters) : []}
      filters={filters}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      canAdd={rows !== null && availableCatalogueEntries(rows.map((row) => row.slug)).length > 0}
      routes={adminContentRoutes}
      statusAction={setSubjectStatusAction}
    />
  );
}
