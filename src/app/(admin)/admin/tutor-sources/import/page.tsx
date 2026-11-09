import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TutorBulkImport } from "@/components/admin/tutor/tutor-bulk-import";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { listTutorAdminSubjects } from "@/lib/content/queries";
import { getPublicEnv } from "@/lib/env";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function TutorSourcesBulkImportPage() {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  if (!hasAdminPermission(context.access, "content.edit")) notFound();
  const subjects = await listTutorAdminSubjects();
  let environmentHost = "local";
  try {
    environmentHost = new URL(getPublicEnv().NEXT_PUBLIC_SUPABASE_URL).host;
  } catch {
    environmentHost = "local";
  }
  return (
    <TutorBulkImport
      subjects={subjects.map((subject) => ({ id: subject.id, name: subject.name, isActive: subject.isActive }))}
      basePath={adminRoutes.tutorSources}
      canPublish={hasAdminPermission(context.access, "content.publish")}
      adminUserId={context.auth.user.id}
      environmentHost={environmentHost}
    />
  );
}
