import styles from "@/components/admin/operations.module.css";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission } from "@/lib/admin/access";
import { createPromotionAction, updatePromotionStatusAction } from "@/lib/admin/promotion-actions";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.promotions");
  return { title: t("title") };
}

export default async function AdminPromotionsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; notice?: string; edit?: string }> }) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const t = await getTranslations("admin.promotions");
  const admin = createSupabaseAdminClient();
  const { q, status, notice, edit } = await searchParams;
  const locale = await getLocale();
  const formatDate = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" });
  const payments = await getTranslations("admin.payments");
  const { data: campaigns, error } = await admin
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

  const now = Date.now();
  const results = (campaigns ?? []).map((campaign) => ({
    ...campaign,
    displayStatus: campaign.status === "paused" ? "paused"
      : campaign.status === "expired" || (campaign.ends_at && Date.parse(campaign.ends_at) <= now) ? "expired"
      : Date.parse(campaign.starts_at) > now ? "scheduled" : "active",
  }));
  const search = typeof q === "string" ? q.trim().toLowerCase() : "";
  const visible = results.filter((campaign) =>
    (!search || (campaign.name + " " + campaign.code).toLowerCase().includes(search)) &&
    (!status || campaign.displayStatus === status),
  );
  const editing = results.find((campaign) => campaign.id === edit);
  const utcField = (value?: string | null) => value ? new Date(value).toISOString().slice(0, 16) : "";
  const statuses = ["active", "scheduled", "expired", "paused"] as const;

  return (
    <section className={styles.page}>
      <h1 className={styles.heading}>{t("title")}</h1>
      {notice === "saved" || notice === "failed" || notice === "invalid"
        ? <p className={styles.panel} role={notice === "saved" ? "status" : "alert"}>{t(notice)}</p>
        : null}
      <details className={styles.panel} open={editing || notice === "invalid" || notice === "failed" ? true : undefined}>
      <summary className={styles.button}>{t(editing ? "edit" : "create")}</summary>
      <form className={styles.filters} action={createPromotionAction}>
        {editing ? <input type="hidden" name="id" value={editing.id} /> : null}
        <label>
          {t("name")}
          <input name="name" defaultValue={editing?.name} required />
        </label>
        <label>
          {t("code")}
          <input name="code" defaultValue={editing?.code} readOnly={!!editing} required />
        </label>
        <label>
          {t("type")}
          <select name="discountType" defaultValue={editing?.discount_type ?? "percent"}>
            <option value="percent">{t("percent")}</option>
            <option value="fixed">{t("fixed")}</option>
          </select>
        </label>
        <label>
          {t("percentOff")}
          <input name="percentOff" defaultValue={editing?.percent_off ?? ""} type="number" min="0.01" max="100" step="0.01" />
        </label>
        <label>
          {t("amountOff")}
          <input name="amountOffGhs" defaultValue={editing?.amount_off_pesewas == null ? "" : editing.amount_off_pesewas / 100} type="number" min="0.01" step="0.01" />
        </label>
        <label>
          <input type="checkbox" name="plan_weekly" defaultChecked={editing?.eligible_plans.includes("weekly") ?? true} /> Weekly
        </label>
        <label>
          <input type="checkbox" name="plan_monthly" defaultChecked={editing?.eligible_plans.includes("monthly") ?? true} /> Monthly
        </label>
        <label>
          <input type="checkbox" name="plan_yearly" defaultChecked={editing?.eligible_plans.includes("yearly") ?? true} /> Yearly
        </label>
        <label>
          {t("starts")} (UTC)
          <input name="startsAt" defaultValue={utcField(editing?.starts_at)} type="datetime-local" />
        </label>
        <label>
          {t("ends")} (UTC)
          <input name="endsAt" defaultValue={utcField(editing?.ends_at)} type="datetime-local" />
        </label>
        <label>
          {t("usageLimit")}
          <input name="usageLimit" defaultValue={editing?.usage_limit ?? ""} type="number" min="1" />
        </label>
        <label>
          {t("perStudent")}
          <input name="perStudentLimit" defaultValue={editing?.per_student_limit ?? ""} type="number" min="1" />
        </label>
        <button type="submit" className={styles.button + " " + styles.primary}>{t(editing ? "save" : "create")}</button>
      </form>
      </details>

      <dl className={styles.summary}>
        {statuses.map((key) => <div key={key} className={styles.panel}>
          <dt>{t(key)}</dt><dd>{results.filter((campaign) => campaign.displayStatus === key).length}</dd>
        </div>)}
      </dl>
      <form method="get" className={styles.panel + " " + styles.filters}>
        <label>{payments("search")}<input name="q" defaultValue={search} /></label>
        <label>{payments("status")}<select name="status" defaultValue={status ?? ""}>
          <option value="">{payments("all")}</option>
          {statuses.map((key) => <option key={key} value={key}>{t(key)}</option>)}
        </select></label>
        <button className={styles.button} type="submit">{payments("search")}</button>
      </form>
      {error ? <p role="alert">{payments("loadError")}</p> : visible.length === 0 ? <p>{t("empty")}</p> : null}
      <div className={styles.panel + " " + styles.tableWrap}>
        <table className={styles.table}>
          <thead><tr><th>{t("name")}</th><th>{t("type")}</th><th>{payments("planColumn")}</th><th>{t("redemptions")}</th><th>{t("starts")} / {t("ends")}</th><th>{payments("status")}</th><th>{payments("action")}</th></tr></thead>
          <tbody>
        {visible.map((campaign) => {
          const summary = stats.get(campaign.id) ?? { count: 0, discount: 0, sales: 0 };
          return (
            <tr key={campaign.id}>
              <td><strong>{campaign.name}</strong><p><code>{campaign.code}</code></p></td>
              <td>{campaign.discount_type === "percent" ? campaign.percent_off + "%" : "GHS " + ((campaign.amount_off_pesewas ?? 0) / 100).toFixed(2)}</td>
              <td>{campaign.eligible_plans.join(", ")}</td>
              <td>{summary.count}{campaign.usage_limit ? " / " + campaign.usage_limit : ""}</td>
              <td>{formatDate.format(new Date(campaign.starts_at))}<br />{campaign.ends_at ? formatDate.format(new Date(campaign.ends_at)) : "—"}</td>
              <td><span className={styles.badge}>{t(campaign.displayStatus as (typeof statuses)[number])}</span></td>
              <td><a className={styles.button} href={"/admin/promotions?edit=" + campaign.id}>{t("edit")}</a><form className={styles.actions} action={updatePromotionStatusAction}>
                <input type="hidden" name="id" value={campaign.id} />
                <button className={styles.button} type="submit" name="status" value="paused">
                  {t("pause")}
                </button>
                <button className={styles.button} type="submit" name="status" value="expired">
                  {t("expire")}
                </button>
                <button className={styles.button} type="submit" name="status" value="active">
                  {t("activate")}
                </button>
              </form></td>
            </tr>
          );
        })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
