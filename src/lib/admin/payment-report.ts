import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export type PaymentFilters = {
  page?: string; plan?: string; q?: string; status?: string; environment?: string; channel?: string; from?: string; to?: string;
};

export function paymentReportEnvironment(filters: PaymentFilters) {
  return filters.environment === "test" ? "test" : "live";
}

export function paymentReportQuery(filters: PaymentFilters) {
  const admin = createSupabaseAdminClient();
  let query = admin.from("payments").select(
    "id, reference, status, amount, currency, total_pesewas, environment, created_at, student_id, promo_code, payment_channel, paid_at, access_starts_at, access_expires_at, access_reverted_at, subscription_plans!payments_plan_id_fkey(name, slug)",
    { count: "exact" },
  ).eq("environment", paymentReportEnvironment(filters))
    .order("created_at", { ascending: false }).order("id");

  if (["weekly", "monthly", "yearly"].includes(filters.plan ?? "")) {
    query = query.not("subscription_plans", "is", null).eq("subscription_plans.slug", filters.plan!);
  }
  const datePattern = /^\d{4}-\d{2}-\d{2}$/;
  if (filters.from && datePattern.test(filters.from)) query = query.gte("created_at", filters.from + "T00:00:00Z");
  if (filters.to && datePattern.test(filters.to)) query = query.lte("created_at", filters.to + "T23:59:59.999999Z");
  if (filters.channel === "card" || filters.channel === "mobile_money") query = query.eq("payment_channel", filters.channel);
  if (filters.status && ["pending", "success", "failed", "abandoned", "refunded", "reversed"].includes(filters.status)) {
    query = query.eq("status", filters.status);
  }
  const reference = filters.q?.replace(/[^a-zA-Z0-9-]/g, "").slice(0, 100);
  if (reference) query = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference)
    ? query.eq("student_id", reference) : query.ilike("reference", "%" + reference + "%");
  return query;
}
