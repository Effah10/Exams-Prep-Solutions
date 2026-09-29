import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { ContentLoadError } from "@/components/admin/content/content-parts";
import { adminContentRoutes } from "@/components/admin/content/content-routes";
import { SubjectDetailView } from "@/components/admin/content/subject-views";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { updateSubjectAction } from "@/lib/content/manage-actions";
import { parseManageNotice } from "@/lib/content/manage-rules";
import { getManageSubject } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("editSubject") };
}

export default async function AdminSubjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ notice?: string }>;
}) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;

  const [{ id }, query] = await Promise.all([params, searchParams]);
  const result = await getManageSubject(id);
  if (!result.ok) return <ContentLoadError back={{ href: adminContentRoutes.subjects, labelKey: "subjectDetail.allSubjects" }} />;
  if (!result.data) notFound();

  return (
    <SubjectDetailView
      subject={result.data}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      notice={parseManageNotice(query.notice)}
      routes={adminContentRoutes}
      updateAction={updateSubjectAction}
    />
  );
}
