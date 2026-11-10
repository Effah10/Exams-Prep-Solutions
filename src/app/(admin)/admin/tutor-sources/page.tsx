import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { TutorSourceList } from "@/components/admin/tutor/tutor-source-list";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { listTutorSourcesAction } from "@/lib/admin/tutor-desk-actions";
import { adminRoutes } from "@/lib/constants/routes";
import { listTutorAdminSubjects } from "@/lib/content/queries";
import { parseTutorSourceFilters, parseTutorSourcePage, tutorSourceOffset, TUTOR_SOURCE_PAGE_SIZE } from "@/lib/tutor/knowledge/desk-state.ts";
import { redirect } from "next/navigation";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function TutorSourcesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const params = await searchParams;
  const filters = parseTutorSourceFilters(params);
  const page = parseTutorSourcePage(params.page);
  const [listed, subjects] = await Promise.all([
    listTutorSourcesAction({ ...filters, limit: TUTOR_SOURCE_PAGE_SIZE, offset: tutorSourceOffset(page) }),
    listTutorAdminSubjects(),
  ]);
  if (listed.status === "ok" && listed.total > 0 && listed.items.length === 0 && page > 1) {
    const last = Math.ceil(listed.total / TUTOR_SOURCE_PAGE_SIZE);
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(filters)) if (value) query.set(key, value);
    if (last > 1) query.set("page", String(last));
    redirect(query.size ? `${adminRoutes.tutorSources}?${query}` : adminRoutes.tutorSources);
  }
  const approvedNotice = params.approved === "1" || (Array.isArray(params.approved) && params.approved[0] === "1");
  return (
    <TutorSourceList
      items={listed.status === "ok" ? listed.items : null}
      total={listed.status === "ok" ? listed.total : 0}
      page={page}
      filters={filters}
      subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.isActive }))}
      basePath={adminRoutes.tutorSources}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      failed={listed.status !== "ok"}
      approvedNotice={approvedNotice}
    />
  );
}
