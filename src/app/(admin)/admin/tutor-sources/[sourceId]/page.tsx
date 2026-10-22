import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TutorSourceEditor } from "@/components/admin/tutor/tutor-source-editor";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { loadTutorSourceDesk } from "@/lib/admin/tutor-desk-actions";
import { adminRoutes } from "@/lib/constants/routes";
import { listManageSubjects } from "@/lib/content/manage-supabase";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function TutorSourcePage({ params }: { params: Promise<{ sourceId: string }> }) {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  const { sourceId } = await params;
  const [loaded, subjects] = await Promise.all([loadTutorSourceDesk(sourceId), listManageSubjects()]);
  if (loaded.status !== "ok") notFound();
  return (
    <TutorSourceEditor
      initial={loaded.model}
      subjects={subjects.ok ? subjects.data.map((subject) => ({ id: subject.id, name: subject.name })) : []}
      canEdit={hasAdminPermission(context.access, "content.edit")}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      basePath={adminRoutes.tutorSources}
    />
  );
}
