import { PromotionControls } from "@/components/admin/promotion-controls";
import { PromotionDrawer } from "@/components/admin/promotion-drawer";
import drawerStyles from "@/components/admin/promotion-drawer.module.css";
import styles from "@/components/admin/operations.module.css";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { AdminSelectField } from "@/components/admin/content/admin-select";
import { requireAdminPermission } from "@/lib/admin/access";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.promotions");
  return { title: t("title") };
}

function campaignDisplayStatus(campaign: { status: string; starts_at: string; ends_at: string | null }) {
  const now = Date.now();
  if (campaign.status === "paused") return "paused";
  if (campaign.status === "expired" || (campaign.ends_at && Date.parse(campaign.ends_at) <= now)) return "expired";
  return Date.parse(campaign.starts_at) > now ? "scheduled" : "active";
}

export default async function AdminPromotionsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; notice?: string; edit?: string; create?: string }> }) {
  const gate = await requireAdminPermission("payments.view");
  if (!gate.ok) return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  const t = await getTranslations("admin.promotions");
  const admin = createSupabaseAdminClient();
  const { q, status, notice, edit, create } = await searchParams;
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

  const results = (campaigns ?? []).map((campaign) => ({ ...campaign, displayStatus: campaignDisplayStatus(campaign) }));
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
      <div className={drawerStyles.headRow}>
        <h1 className={styles.heading}>{t("title")}</h1>
        <PromotionDrawer
          key={`${edit ?? ""}:${notice ?? ""}:${create ?? ""}`}
          campaign={editing ? {
            id: editing.id,
            name: editing.name,
            code: editing.code,
            discountType: editing.discount_type === "fixed" ? "fixed" : "percent",
            percentOff: editing.percent_off,
            amountOffGhs: editing.amount_off_pesewas == null ? null : editing.amount_off_pesewas / 100,
            eligiblePlans: editing.eligible_plans,
            startsAt: utcField(editing.starts_at),
            endsAt: utcField(editing.ends_at),
            usageLimit: editing.usage_limit,
            perStudentLimit: editing.per_student_limit,
          } : null}
          initialOpen={Boolean(editing) || create === "1" || notice === "invalid" || notice === "failed"}
          serverNotice={notice === "invalid" || notice === "failed" ? notice : null}
        />
      </div>
      {notice === "saved" || notice === "failed" || notice === "invalid"
        ? <p className={styles.panel} role={notice === "saved" ? "status" : "alert"}>{t(notice)}</p>
        : null}

      <dl className={styles.summary}>
        {statuses.map((key) => <div key={key} className={styles.panel}>
          <dt>{t(key)}</dt><dd>{results.filter((campaign) => campaign.displayStatus === key).length}</dd>
        </div>)}
      </dl>
      <form method="get" className={styles.panel + " " + styles.filters}>
        <label>{payments("search")}<input name="q" defaultValue={search} /></label>
        <div className={styles.filterField}>
          <label id="promotion-status-label" htmlFor="promotion-status">{payments("status")}</label>
          <AdminSelectField
            id="promotion-status"
            labelId="promotion-status-label"
            name="status"
            defaultValue={statuses.find((key) => key === status) ?? ""}
            options={[{ value: "", label: payments("all") }, ...statuses.map((key) => ({ value: key, label: t(key) }))]}
          />
        </div>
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
              <td><PromotionControls id={campaign.id} code={campaign.code} name={campaign.name} status={campaign.status} editHref={"/admin/promotions?edit=" + campaign.id} /></td>
            </tr>
          );
        })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
