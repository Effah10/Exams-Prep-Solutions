import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminPaymentCheck } from "@/components/admin/payments/admin-payment-check";
import { requireAdminPermission } from "@/lib/admin/access";
import { formatPesewasLabel } from "@/lib/billing/money";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { paymentReportEnvironment, paymentReportQuery, type PaymentFilters } from "@/lib/admin/payment-report";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.payments");
  return { title: t("title") };
}

export default async function AdminPaymentsPage({
  searchParams,
}: {
  searchParams: Promise<PaymentFilters>;
}) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const params = await searchParams;
  const t = await getTranslations("admin.payments");
  const environment = paymentReportEnvironment(params);
  const { data, count, error } = await paymentReportQuery(params).limit(100);
  const admin = createSupabaseAdminClient();
  const ids = (data ?? []).map((row) => row.id);
  const audit = ids.length ? await admin.from("admin_audit_logs")
    .select("entity_id, action, created_at").eq("entity_type", "payment")
    .in("entity_id", ids).order("created_at", { ascending: false }).limit(200) : null;
  const exportParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") exportParams.set(key, value);
  }
  const totalFor = (status: string) => (data ?? []).reduce((total, row) =>
    row.status === status ? total + (row.total_pesewas ?? Math.round(Number(row.amount) * 100)) : total, 0);
  const displayedSuccessfulTotal = (data ?? []).reduce((total, row) =>
    row.status === "success" ? total + (row.total_pesewas ?? Math.round(Number(row.amount) * 100)) : total, 0);

  return (
    <section>
      <h1>{t("title")}</h1>
      <form method="get">
        <label>
          {t("environment")}
          <select name="environment" defaultValue={environment}>
            <option value="test">TEST</option>
            <option value="live">LIVE</option>
          </select>
        </label>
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
        <label>{t("filterFrom")}<input type="date" name="from" defaultValue={params.from} /></label>
        <label>{t("filterTo")}<input type="date" name="to" defaultValue={params.to} /></label>
        <label>{t("filterChannel")}<select name="channel" defaultValue={params.channel ?? ""}>
          <option value="">{t("all")}</option><option value="card">{t("filterCard")}</option>
          <option value="mobile_money">{t("filterMobileMoney")}</option>
        </select></label>
        <button type="submit">{t("search")}</button>
      </form>
      <a href={"/api/admin/payments/export?" + exportParams.toString()}>{t("exportCsv")}</a>
      {error ? <p role="alert">{t("loadError")}</p> : (
        <p>{t("filteredSummary", { environment: environment.toUpperCase(), count: count ?? 0, total: formatPesewasLabel(displayedSuccessfulTotal) })}</p>
      )}
      {!error && <p>{t("adjustmentsShown", { refunds: formatPesewasLabel(totalFor("refunded")), reversals: formatPesewasLabel(totalFor("reversed")) })}</p>}
      <div style={{ overflowX: "auto" }}>
      <table>
        <thead>
          <tr>
            <th>{t("reference")}</th>
            <th>{t("status")}</th>
            <th>{t("total")}</th>
            <th>{t("environment")}</th>
            <th>{t("studentColumn")}</th><th>{t("planColumn")}</th><th>{t("dateColumn")}</th><th>{t("channelColumn")}</th>
            <th>{t("promo")}</th>
            <th>{t("action")}</th>
          </tr>
        </thead>
        <tbody>
          {(data ?? []).map((row) => (
            <tr key={row.id}>
              <td>
                <details>
                  <summary>{row.reference}</summary>
                  <dl>
                    <dt>{t("paidAt")}</dt><dd>{row.paid_at ?? "?"}</dd>
                    <dt>{t("accessWindow")}</dt><dd>{row.access_starts_at ?? "?"} / {row.access_expires_at ?? "?"}</dd>
                    <dt>{t("accessReverted")}</dt><dd>{row.access_reverted_at ?? "?"}</dd>
                  </dl>
                  {(audit?.data ?? []).filter((event) => event.entity_id === row.id).map((event, index) => (
                    <p key={index}>{t("reconciled")} ? {event.created_at}</p>
                  ))}
                </details>
              </td>
              <td>{row.status}</td>
              <td>{formatPesewasLabel(row.total_pesewas ?? Math.round(Number(row.amount) * 100))}</td>
              <td>{row.environment}</td>
              <td>{row.student_id}</td>
              <td>{(row.subscription_plans as unknown as { name: string } | null)?.name ?? ""}</td>
              <td>{row.created_at}</td><td>{row.payment_channel ?? ""}</td>
              <td>{row.promo_code ?? ""}</td>
              <td>
                {row.status === "pending" ? <AdminPaymentCheck reference={row.reference} label={t("checkStatus")} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}
