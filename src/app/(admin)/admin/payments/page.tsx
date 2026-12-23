import styles from "@/components/admin/operations.module.css";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminSelectField } from "@/components/admin/content/admin-select";
import { AdminPaymentCheck } from "@/components/admin/payments/admin-payment-check";
import { requireAdminPermission } from "@/lib/admin/access";
import { formatPesewasLabel } from "@/lib/billing/money";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { paymentReportEnvironment, paymentReportQuery, type PaymentFilters } from "@/lib/admin/payment-report";

const PAYMENT_STATUSES = ["pending", "success", "failed", "abandoned", "refunded", "reversed"] as const;
const PAYMENT_PLANS = ["weekly", "monthly", "yearly"] as const;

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
  const locale = await getLocale();
  const dateFormat = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" });
  const formatDate = (value?: string | null) => value ? dateFormat.format(new Date(value)) : "—";
  const history = await getTranslations("student.plans.receipt");
  const plans = await getTranslations("admin.promotions.drawer.plans");
  const statusLabel = (value: string) => {
    const status = PAYMENT_STATUSES.find((item) => item === value);
    return status ? t(`statuses.${status}`) : "—";
  };
  const environment = paymentReportEnvironment(params);
  const page = Math.max(1, Math.min(100000, Number.parseInt(params.page ?? "1", 10) || 1));
  const pageSize = 25;
  const { data, count, error } = await paymentReportQuery(params)
    .range((page - 1) * pageSize, page * pageSize - 1);
  const admin = createSupabaseAdminClient();
  const ids = (data ?? []).map((row) => row.id);
  const audit = ids.length ? await admin.from("admin_audit_logs")
    .select("entity_id, action, created_at").eq("entity_type", "payment")
    .in("entity_id", ids).order("created_at", { ascending: false }).limit(200) : null;
  const exportParams = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (key !== "page" && typeof value === "string") exportParams.set(key, value);
  }
  const totals = new Map<string, number>();
  const counts = new Map<string, number>();
  let totalsError = false;
  for (let offset = 0; !error; offset += 500) {
    const { data: batch, error: aggregateError } = await paymentReportQuery(params).range(offset, offset + 499);
    if (aggregateError) { totalsError = true; break; }
    for (const row of batch) {
      counts.set(row.status, (counts.get(row.status) ?? 0) + 1);
      totals.set(row.status, (totals.get(row.status) ?? 0) + (row.total_pesewas ?? Math.round(Number(row.amount) * 100)));
    }
    if (batch.length < 500) break;
  }
  const totalFor = (status: string) => totals.get(status) ?? 0;
  const displayedSuccessfulTotal = totalFor("success");
  const pageHref = (next: number) => "/admin/payments?" + new URLSearchParams({
    ...Object.fromEntries(exportParams), page: String(next),
  });

  return (
    <section className={styles.page}>
      <h1 className={styles.heading}>{t("title")}</h1>
      <form method="get" className={styles.panel + " " + styles.filters}>
        <div className={styles.filterField}>
          <label id="payment-environment-label" htmlFor="payment-environment">{t("environment")}</label>
          <AdminSelectField
            id="payment-environment"
            labelId="payment-environment-label"
            name="environment"
            defaultValue={environment}
            allValue={null}
            options={[
              { value: "test", label: t("environmentTest") },
              { value: "live", label: t("environmentLive") },
            ]}
          />
        </div>
        <label>
          {t("search")}
          <input name="q" defaultValue={params.q ?? ""} />
        </label>
        <div className={styles.filterField}>
          <label id="payment-status-label" htmlFor="payment-status">{t("status")}</label>
          <AdminSelectField
            id="payment-status"
            labelId="payment-status-label"
            name="status"
            defaultValue={PAYMENT_STATUSES.find((value) => value === params.status) ?? ""}
            options={[{ value: "", label: t("all") }, ...PAYMENT_STATUSES.map((value) => ({ value, label: t(`statuses.${value}`) }))]}
          />
        </div>
        <label>{t("filterFrom")}<input type="date" name="from" defaultValue={params.from} /></label>
        <label>{t("filterTo")}<input type="date" name="to" defaultValue={params.to} /></label>
        <div className={styles.filterField}>
          <label id="payment-channel-label" htmlFor="payment-channel">{t("filterChannel")}</label>
          <AdminSelectField
            id="payment-channel"
            labelId="payment-channel-label"
            name="channel"
            defaultValue={params.channel === "card" || params.channel === "mobile_money" ? params.channel : ""}
            options={[
              { value: "", label: t("all") },
              { value: "card", label: t("filterCard") },
              { value: "mobile_money", label: t("filterMobileMoney") },
            ]}
          />
        </div>
        <div className={styles.filterField}>
          <label id="payment-plan-label" htmlFor="payment-plan">{t("planColumn")}</label>
          <AdminSelectField
            id="payment-plan"
            labelId="payment-plan-label"
            name="plan"
            defaultValue={PAYMENT_PLANS.find((value) => value === params.plan) ?? ""}
            options={[{ value: "", label: t("all") }, ...PAYMENT_PLANS.map((value) => ({ value, label: plans(value) }))]}
          />
        </div>
        <button type="submit" className={styles.button + " " + styles.primary}>{t("search")}</button>
      </form>
      <div className={styles.actions}>
        <a className={styles.button} href={"/admin/payments?environment=" + environment}>{t("clearFilters")}</a>
        <a className={styles.button} href={"/api/admin/payments/export?" + exportParams.toString()}>{t("exportCsv")}</a>
      </div>
      {error || totalsError ? <p role="alert">{t("loadError")}</p> : (
        <p>{t("filteredSummary", { environment: environment.toUpperCase(), count: count ?? 0, total: formatPesewasLabel(displayedSuccessfulTotal) })}</p>
      )}
      {!error && !totalsError ? (
        <dl className={styles.summary}>
          {[
            [t("gross"), formatPesewasLabel(totalFor("success") + totalFor("refunded") + totalFor("reversed"))],
            [t("net"), formatPesewasLabel(totalFor("success"))],
            [t("statuses.success"), counts.get("success") ?? 0],
            [t("statuses.pending"), counts.get("pending") ?? 0],
            [t("statuses.failed"), (counts.get("failed") ?? 0) + (counts.get("abandoned") ?? 0)],
            [t("statuses.refunded"), formatPesewasLabel(totalFor("refunded"))],
            [t("statuses.reversed"), formatPesewasLabel(totalFor("reversed"))],
          ].map(([label, value]) => <div className={styles.panel} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      ) : null}
      {!error && !totalsError ? <p className={styles.note}>{t("collectionsBasis")}</p> : null}
      {!error && data?.length === 0 ? <p className={styles.panel}>{t("empty")}</p> : null}
      <div className={styles.panel + " " + styles.tableWrap} tabIndex={0} role="region" aria-label={t("title")}>
      <table className={styles.table}>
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
                    <dt>{t("paidAt")}</dt><dd>{formatDate(row.paid_at)}</dd>
                    <dt>{t("accessWindow")}</dt><dd>{formatDate(row.access_starts_at)} / {formatDate(row.access_expires_at)}</dd>
                    <dt>{t("accessReverted")}</dt><dd>{formatDate(row.access_reverted_at)}</dd>
                  </dl>
                  {(audit?.data ?? []).filter((event) => event.entity_id === row.id).map((event, index) => (
                    <p key={index}>{t("reconciled")} · {formatDate(event.created_at)}</p>
                  ))}
                </details>
              </td>
              <td><span className={styles.badge}>{statusLabel(row.status)}</span></td>
              <td>{formatPesewasLabel(row.total_pesewas ?? Math.round(Number(row.amount) * 100))}</td>
              <td>{row.environment}</td>
              <td>{row.student_id}</td>
              <td>{(row.subscription_plans as unknown as { name: string } | null)?.name ?? ""}</td>
              <td><time dateTime={row.created_at}>{formatDate(row.created_at)}</time></td>
              <td>{row.payment_channel === "card" ? t("filterCard") : row.payment_channel === "mobile_money" ? t("filterMobileMoney") : "—"}</td>
              <td>{row.promo_code ?? ""}</td>
              <td>
                {row.status === "pending" ? <AdminPaymentCheck reference={row.reference} label={t("checkStatus")} /> : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
      <nav className={styles.actions} aria-label={t("title")}>
        {page > 1 ? <a className={styles.button} href={pageHref(page - 1)} aria-label={history("previousPage")}>←</a> : null}
        <span>{page} / {Math.max(1, Math.ceil((count ?? 0) / pageSize))}</span>
        {page * pageSize < (count ?? 0) ? <a className={styles.button} href={pageHref(page + 1)} aria-label={history("nextPage")}>→</a> : null}
      </nav>
    </section>
  );
}
