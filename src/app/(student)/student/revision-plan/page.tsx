import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentRevisionPlanView } from "@/components/student/revision-plan/student-revision-plan-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadRevisionPlan } from "@/lib/student/revision-plan/queries";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentRevisionPlan") };
}

export default async function StudentRevisionPlanPage() {
  await requireStudent();
  const plan = await loadRevisionPlan();
  return (
    <StudentRevisionPlanView
      status={plan.status}
      plan={plan.status === "ok" ? plan.data : null}
    />
  );
}
