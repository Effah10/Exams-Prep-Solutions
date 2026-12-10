import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";

import { requireStudent } from "@/lib/auth/require-student";
import { formatPesewasLabel } from "@/lib/billing/money";
import { formatDate } from "@/i18n/display";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export default async function PaymentReceiptPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { profile } = await requireStudent();
  const { reference } = await params;
  const t = await getTranslations("student.plans.receipt");
  const locale = await getLocale();
  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("payments")
    .select("reference, student_id, status, plan_price_pesewas, discount_pesewas, fee_pesewas, total_pesewas, access_starts_at, access_expires_at, quote_breakdown, subscription_plans(name, slug)")
    .eq("reference", decodeURIComponent(reference))
    .maybeSingle();

  if (!data || data.student_id !== profile.id || data.status !== "success") {
    return <p role="alert">{t("missing")}</p>;
  }

  const breakdown = (data.quote_breakdown ?? {}) as {
    plan?: string;
    planPricePesewas?: number;
    discountPesewas?: number;
    feePesewas?: number;
    totalPesewas?: number;
  };
  const planRelation = data.subscription_plans as { name?: string } | { name?: string }[] | null;
  const planName = Array.isArray(planRelation) ? planRelation[0]?.name : planRelation?.name;

  return (
    <article>
      <h1>{t("title")}</h1>
      <dl>
        <div>
          <dt>{t("plan")}</dt>
          <dd>{planName ?? breakdown.plan}</dd>
        </div>
        <div>
          <dt>{t("price")}</dt>
          <dd>{formatPesewasLabel(breakdown.planPricePesewas ?? data.plan_price_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("discount")}</dt>
          <dd>{formatPesewasLabel(breakdown.discountPesewas ?? data.discount_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("fee")}</dt>
          <dd>{formatPesewasLabel(breakdown.feePesewas ?? data.fee_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("total")}</dt>
          <dd>{formatPesewasLabel(breakdown.totalPesewas ?? data.total_pesewas ?? 0)}</dd>
        </div>
        <div>
          <dt>{t("reference")}</dt>
          <dd>{data.reference}</dd>
        </div>
        <div>
          <dt>{t("starts")}</dt>
          <dd>{data.access_starts_at ? formatDate(data.access_starts_at, locale) : "—"}</dd>
        </div>
        <div>
          <dt>{t("expires")}</dt>
          <dd>{data.access_expires_at ? formatDate(data.access_expires_at, locale) : "—"}</dd>
        </div>
      </dl>
      <p>{t("noRenewal")}</p>
      <Link href="/student/plans">{t("back")}</Link>
    </article>
  );
}
