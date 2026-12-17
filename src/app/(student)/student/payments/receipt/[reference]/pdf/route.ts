import { getLocale, getTranslations } from "next-intl/server";

import { formatDate } from "@/i18n/display";
import { requireStudent } from "@/lib/auth/require-student";
import { formatPesewasLabel } from "@/lib/billing/money";
import { buildReceiptPdf } from "@/lib/billing/receipt-pdf";
import { isApprovedBillingTester } from "@/lib/billing/test-account";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export async function GET(_: Request, { params }: { params: Promise<{ reference: string }> }) {
  const { profile, user } = await requireStudent();
  const { reference } = await params;
  const headers = { "Cache-Control": "private, no-store" };
  if (!/^[a-z0-9_-]{1,100}$/i.test(reference)) return new Response(null, { status: 404, headers });

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("status,environment,amount,paid_at,payment_channel,plan_price_pesewas,discount_pesewas,fee_pesewas,total_pesewas,access_starts_at,access_expires_at,subscription_plans!payments_plan_id_fkey(name)")
    .eq("student_id", profile.id)
    .eq("reference", reference)
    .maybeSingle();
  if (!data || (data.status !== "success" && data.status !== "refunded" && data.status !== "reversed")) {
    return new Response(null, { status: 404, headers });
  }
  if (data.environment === "test" && !(await isApprovedBillingTester(profile.id))) {
    return new Response(null, { status: 404, headers });
  }

  const t = await getTranslations("student.plans.receipt");
  const status = data.status as "success" | "refunded" | "reversed";
  const statusLabel = t(`status.${status}`);
  const locale = await getLocale();
  const date = (value: string | null) => value ? formatDate(value, locale) : "-";
  const plan = data.subscription_plans as { name?: string } | { name?: string }[] | null;
  const planName = Array.isArray(plan) ? plan[0]?.name : plan?.name;
  const paidAt = data.paid_at ? new Intl.DateTimeFormat(locale, {
    dateStyle: "medium", timeStyle: "short", timeZone: "Africa/Accra",
  }).format(new Date(data.paid_at)) : "-";
  const pdf = await buildReceiptPdf({
    title: t("title"), reference, status: statusLabel, test: data.environment === "test",
    rows: [
      [profile.fullName, user.email ?? ""],
      [t(data.payment_channel === "mobile_money" ? "momo" : data.payment_channel === "card" ? "card" : "provider"), paidAt],
      [t("plan"), planName ?? "-"],
      [t("starts"), date(data.access_starts_at)],
      [t("expires"), date(data.access_expires_at)],
    ],
    charges: [
      [t("price"), formatPesewasLabel(data.plan_price_pesewas ?? 0)],
      [t("discount"), formatPesewasLabel(data.discount_pesewas ?? 0)],
      [t("fee"), formatPesewasLabel(data.fee_pesewas ?? 0)],
    ],
    total: [t("total"), formatPesewasLabel(data.total_pesewas ?? Math.round(Number(data.amount) * 100))],
    renewalNote: t("noRenewal"),
  });
  return new Response(Uint8Array.from(pdf).buffer, { headers: {
    ...headers,
    "Content-Type": "application/pdf",
    "Content-Disposition": `attachment; filename="receipt-${reference}.pdf"`,
  } });
}
