import type { Metadata } from "next";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import { AdminAccessState } from "@/components/admin/admin-access-state";
import { requireAdminPermission } from "@/lib/admin/access";
import { isKnownAuditAction } from "@/lib/admin/dashboard-summary";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-dashboard.module.css";

const PAGE_SIZE = 50;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("admin.nav");
  return { title: t("audit") };
}

type AuditRow = {
  id: string;
  action: string;
  entity_type: string;
  created_at: string;
  actor_name: string | null;
};

export default async function AdminAuditPage({ searchParams }: { searchParams: Promise<{ before?: string }> }) {
  const gate = await requireAdminPermission("audit.view");
  if (!gate.ok) {
    return gate.reason === "denied" ? null : <AdminAccessState state="forbidden" />;
  }

  const params = await searchParams;
  const before = params.before && !Number.isNaN(Date.parse(params.before)) ? params.before : null;
  const t = await getTranslations("admin.audit");
  const tOverview = await getTranslations("admin.overview");
  const format = await getFormatter();

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.rpc("admin_list_audit", { p_limit: PAGE_SIZE, p_before: before });
  const rows = (error ? [] : ((data ?? []) as AuditRow[])).filter((row) => typeof row.id === "string");
  const oldest = rows.length === PAGE_SIZE ? rows[rows.length - 1]?.created_at : null;

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.subtitle}>{gate.access.level === "super_admin" ? t("subtitleAll") : t("subtitleScoped")}</p>
        </div>
      </header>

      <section className={cn(styles.card, styles.section)} aria-label={t("title")}>
        {error ? (
          <p className={styles.error} role="alert">
            {t("loadError")}
          </p>
        ) : rows.length === 0 ? (
          <p className={styles.empty}>{before ? t("noOlder") : tOverview("activity.empty")}</p>
        ) : (
          <ul className={styles.list}>
            {rows.map((row) => (
              <li key={row.id} className={cn(styles.listItem, styles.staticRow)}>
                <span className={styles.activityDot} aria-hidden="true" />
                <span className={styles.rowMain}>
                  <span className={cn(styles.rowTitle, "block")}>
                    {isKnownAuditAction(row.action) ? tOverview(`activity.actions.${row.action}`) : row.action}
                  </span>
                  <span className={cn(styles.rowMeta, "block")}>
                    {t("meta", { actor: row.actor_name ?? tOverview("activity.system"), entity: row.entity_type })}
                  </span>
                </span>
                <time className={styles.activityTime} dateTime={row.created_at}>
                  {format.dateTime(new Date(row.created_at), { dateStyle: "medium", timeStyle: "short" })}
                </time>
              </li>
            ))}
          </ul>
        )}
        {oldest || before ? (
          <div className={styles.sectionHead} style={{ marginTop: "0.75rem", marginBottom: 0 }}>
            {before ? (
              <Link href={adminRoutes.audit} className={styles.sectionLink}>
                {t("newest")}
              </Link>
            ) : (
              <span />
            )}
            {oldest ? (
              <Link href={`${adminRoutes.audit}?before=${encodeURIComponent(oldest)}`} className={styles.sectionLink}>
                {t("older")}
              </Link>
            ) : null}
          </div>
        ) : null}
      </section>
    </div>
  );
}
