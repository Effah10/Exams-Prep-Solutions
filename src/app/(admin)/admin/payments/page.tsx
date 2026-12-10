import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminPaymentCheck } from "@/components/admin/payments/admin-payment-check";
import { requireAdminPermission } from "@/lib/admin/access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.payments");
  return { title: t("title") };
}

export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; status?: string }>;
}) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const params = await searchParams;
  const t = await getTranslations("admin.payments");
  const admin = createSupabaseAdminClient();
  let query = admin
    .from("payments")
    .select("id, reference, status, amount, currency, total_pesewas, environment, created_at, student_id, promo_code")
    .order("created_at", { ascending: false })
    .limit(100);

  if (params.status) query = query.eq("status", params.status);
  if (params.q) query = query.ilike("reference", `%${params.q.replace(/[%_]/g, "")}%`);

  const { data } = await query;

  return (
    <section>
      <h1>{t("title")}</h1>
      <form method="get">
        <label>
          {t("search")}
          <input name="q" defaultValue={params.q ?? ""} />
        </label>
        <label>
          {t("status")}
          <select name="status" defaultValue={params.status ?? ""}>
            <option value="">{t("all")}</option>
            <option value="pending">pending</option>
            <option value="success">success</option>
            <option value="failed">failed</option>
            <option value="abandoned">abandoned</option>
            <option value="refunded">refunded</option>
            <option value="reversed">reversed</option>
          </select>
        </label>
        <button type="submit">{t("search")}</button>
      </form>
      <table>
        <thead>
          <tr>
            <th>{t("reference")}</th>
            <th>{t("status")}</th>
            <th>{t("total")}</th>
            <th>{t("environment")}</th>
            <th>{t("promo")}</th>
            <th>{t("action")}</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((row) => (
            <tr key={row.id}>
              <td>{row.reference}</td>
              <td>{row.status}</td>
              <td>{row.total_pesewas === null ? row.amount : `GHS ${(row.total_pesewas / 100).toFixed(2)}`}</td>
              <td>{row.environment}</td>
              <td>{row.promo_code ?? ""}</td>
              <td>
                {row.status === "pending" ? <AdminPaymentCheck reference={row.reference} label={t("checkStatus")} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
