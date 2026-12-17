import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission } from "@/lib/admin/access";
import { createPromotionAction, updatePromotionStatusAction } from "@/lib/admin/promotion-actions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.promotions");
  return { title: t("title") };
}

export default async function AdminPromotionsPage() {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const t = await getTranslations("admin.promotions");
  const admin = createSupabaseAdminClient();
  const { data: campaigns } = await admin
    .from("promotion_campaigns")
    .select("id, name, code, discount_type, percent_off, amount_off_pesewas, eligible_plans, status, usage_limit, per_student_limit, starts_at, ends_at")
    .order("created_at", { ascending: false });
  const { data: redemptions } = await admin
    .from("promotion_redemptions")
    .select("promotion_id, discount_pesewas, sale_pesewas, status");

  const stats = new Map<string, { count: number; discount: number; sales: number }>();
  for (const row of redemptions ?? []) {
    const current = stats.get(row.promotion_id) ?? { count: 0, discount: 0, sales: 0 };
    current.count += 1;
    current.discount += row.discount_pesewas;
    current.sales += row.sale_pesewas;
    stats.set(row.promotion_id, current);
  }

  return (
    <section>
      <h1>{t("title")}</h1>
      <form action={createPromotionAction}>
        <label>
          {t("name")}
          <input name="name" required />
        </label>
        <label>
          {t("code")}
          <input name="code" required />
        </label>
        <label>
          {t("type")}
          <select name="discountType" defaultValue="percent">
            <option value="percent">{t("percent")}</option>
            <option value="fixed">{t("fixed")}</option>
          </select>
        </label>
        <label>
          {t("percentOff")}
          <input name="percentOff" type="number" min="1" max="100" step="0.01" />
        </label>
        <label>
          {t("amountOff")}
          <input name="amountOffGhs" type="number" min="0.01" step="0.01" />
        </label>
        <label>
          <input type="checkbox" name="plan_weekly" defaultChecked /> Weekly
        </label>
        <label>
          <input type="checkbox" name="plan_monthly" defaultChecked /> Monthly
        </label>
        <label>
          <input type="checkbox" name="plan_yearly" defaultChecked /> Yearly
        </label>
        <label>
          {t("starts")}
          <input name="startsAt" type="datetime-local" />
        </label>
        <label>
          {t("ends")}
          <input name="endsAt" type="datetime-local" />
        </label>
        <label>
          {t("usageLimit")}
          <input name="usageLimit" type="number" min="1" />
        </label>
        <label>
          {t("perStudent")}
          <input name="perStudentLimit" type="number" min="1" />
        </label>
        <button type="submit">{t("create")}</button>
      </form>

      <ul>
        {(campaigns ?? []).map((campaign) => {
          const summary = stats.get(campaign.id) ?? { count: 0, discount: 0, sales: 0 };
          return (
            <li key={campaign.id}>
              <strong>{campaign.code}</strong> {campaign.name} · {campaign.status}
              <p>
                {t("redemptions")}: {summary.count}. {t("discountTotal")}: GHS {(summary.discount / 100).toFixed(2)}.{" "}
                {t("sales")}: GHS {(summary.sales / 100).toFixed(2)}.
              </p>
              <form action={updatePromotionStatusAction}>
                <input type="hidden" name="id" value={campaign.id} />
                <button type="submit" name="status" value="paused">
                  {t("pause")}
                </button>
                <button type="submit" name="status" value="expired">
                  {t("expire")}
                </button>
                <button type="submit" name="status" value="active">
                  {t("activate")}
                </button>
              </form>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
