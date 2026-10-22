import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { TutorStageForm } from "@/components/admin/tutor/tutor-stage-form";
import { getAdminContext } from "@/lib/admin/access";
import { hasAdminPermission } from "@/lib/admin/permissions";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("adminTutorSources") };
}

export default async function NewTutorSourcePage() {
  const context = await getAdminContext();
  if (context.state !== "ok") return null;
  if (!hasAdminPermission(context.access, "content.edit")) notFound();
  return <TutorStageForm />;
}
