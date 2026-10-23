import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { TutorAnswerPilot } from "@/components/admin/tutor/tutor-answer-pilot";
import { requireAdminPermission } from "@/lib/admin/access";
import { listManageSubjects } from "@/lib/content/manage-supabase";
import { getTutorAiSettings } from "@/lib/tutor/answer/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.tutorAnswer");
  return { title: t("title") };
}

export default async function AdminTutorAnswerPage() {
  const gate = await requireAdminPermission("content.edit");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;

  const subjects = await listManageSubjects();
  const settings = getTutorAiSettings();

  return (
    <TutorAnswerPilot
      subjects={subjects.ok ? subjects.data.map((subject) => ({ id: subject.id, name: subject.name })) : []}
      configured={settings.enabled}
    />
  );
}
