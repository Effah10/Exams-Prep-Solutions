import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { StudentBillingView } from "@/components/student/student-billing-view";
import { requireStudent } from "@/lib/auth/require-student";
import { paystackEnvironment } from "@/lib/billing/paystack-config";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { loadStudentAccessSummary } from "@/lib/student/access-summary";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("student.billing");
  return { title: t("title") };
}

export default async function StudentBillingPage({searchParams}: {
  searchParams: Promise<{ paymentStatus?: string; paymentPage?: string }>;
}) {
  const { profile } = await requireStudent();
  const testing = paystackEnvironment() === "test" && await isApprovedBillingTester(profile.id);
  const access = await loadStudentAccessSummary(profile.id, testing);
  const supabase = await createSupabaseServerClient();
  const filters = await searchParams;
  const status = ["success","pending","failed","abandoned","refunded","reversed"].find((entry) => entry === filters.paymentStatus);
  const page = Math.max(1, Math.min(100, Number.parseInt(filters.paymentPage ?? "1", 10) || 1));
  const query = supabase
    .from("payments")
    .select("reference, status, total_pesewas, amount, created_at, paid_at, environment, payment_channel, subscription_plans!payments_plan_id_fkey(name)", {count:"exact"})
    .eq("student_id", profile.id)
    .eq("environment", testing ? "test" : "live")
    .order("created_at", { ascending: false })
    .order("reference", { ascending: false });
  const { data, error, count } = await (status ? query.eq("status", status) : query).range((page - 1) * 10, page * 10 - 1);

  // Sum only successful records in this student's selected payment environment.
  let totalPaid: number | null = 0;
  for (let offset = 0; ; offset += 500) {
    const { data: paid, error: sumError } = await supabase.from("payments")
      .select("total_pesewas, amount")
      .eq("student_id", profile.id).eq("environment", testing ? "test" : "live")
      .eq("status", "success").order("id").range(offset, offset + 499);
    if (sumError) {
      totalPaid = null;
      break;
    }
    totalPaid += paid.reduce((sum, row) => sum + (row.total_pesewas ?? Math.round(Number(row.amount) * 100)), 0);
    if (paid.length < 500) break;
  }

  const counts = await Promise.all((["success", "pending", "failed"] as const).map(async (paymentStatus) => {
    const { count, error } = await supabase.from("payments").select("id", { count: "exact", head: true })
      .eq("student_id", profile.id).eq("environment", testing ? "test" : "live").eq("status", paymentStatus);
    return { status: paymentStatus, count: error ? null : count };
  }));

  return (
    <StudentBillingView
      counts={counts}
      testing={testing}
      totalPaid={totalPaid}
      access={access}
      historyPage={page}
      historyPages={Math.min(100, Math.ceil((count ?? 0) / 10))}
      historyFilter={status}
      historyError={!!error}
      history={(data ?? []).map((row) => ({
        reference: row.reference,
        status: row.status,
        totalPesewas: row.total_pesewas ?? Math.round(Number(row.amount) * 100),
        createdAt: row.paid_at ?? row.created_at,
        method: row.payment_channel,
        environment: row.environment,
        plan: (Array.isArray(row.subscription_plans) ? row.subscription_plans[0] : row.subscription_plans)?.name,
      }))}
    />
  );
}
