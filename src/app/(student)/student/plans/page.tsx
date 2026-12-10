import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentPlansView } from "@/components/student/student-plans-view";
import { requireStudent } from "@/lib/auth/require-student";
import { loadStudentAccessSummary } from "@/lib/student/access-summary";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("studentPlans") };
}

export default async function StudentPlansPage() {
  const { profile } = await requireStudent();
  const access = await loadStudentAccessSummary(profile.id);
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, status, total_pesewas, created_at")
    .eq("student_id", profile.id)
    .order("created_at", { ascending: false })
    .limit(20);

  return (
    <StudentPlansView
      access={access}
      history={(data ?? []).map((row) => ({
        reference: row.reference,
        status: row.status,
        totalPesewas: row.total_pesewas ?? null,
        createdAt: row.created_at,
      }))}
    />
  );
}
