import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentPlansView } from "@/components/student/student-plans-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadStudentAccessSummary } from "@/lib/student/access-summary";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPlans") };
}

export default async function StudentPlansPage() {
  const { profile } = await requireStudent();
  const access = await loadStudentAccessSummary(profile.id);

  return <StudentPlansView access={access} />;
}
