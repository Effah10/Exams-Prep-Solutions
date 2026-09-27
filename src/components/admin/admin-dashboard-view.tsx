import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  CircleCheck,
  FileQuestion,
  FileText,
  GraduationCap,
  History,
  Inbox,
  Info,
  LifeBuoy,
  MessageSquare,
  Plus,
  ScrollText,
  UsersRound,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import type { DashboardResult } from "@/lib/admin/dashboard";
import { auditActionArea, auditActionLabel, type AuditActionArea } from "@/lib/admin/audit-labels";
import {
  DASHBOARD_ACTIVITY_LIMIT,
  contentStatus,
  dashboardMetrics,
  dashboardPrimaryAction,
  dashboardQuickActions,
  dashboardSections,
  type DashboardActionId,
  type DashboardMetric,
  type DashboardMetricId,
} from "@/lib/admin/dashboard-layout";
import type { DashboardSummary } from "@/lib/admin/dashboard-summary";
import { hasAdminPermission, type AdminAccess } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { isTicketCategory, isTicketPriority } from "@/lib/support/ticket-status";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-dashboard.module.css";

type AdminDashboardViewProps = {
  access: AdminAccess;
  result: DashboardResult;
  now: Date;
};

const ACTION_HREF: Record<DashboardActionId, string> = {
  addQuestion: adminRoutes.questionNew,
  subjects: adminRoutes.subjects,
  support: adminRoutes.support,
  team: adminRoutes.team,
  audit: adminRoutes.audit,
};

const ACTION_ICON: Record<DashboardActionId, LucideIcon> = {
  addQuestion: Plus,
  subjects: BookOpen,
  support: LifeBuoy,
  team: UsersRound,
  audit: ScrollText,
};

const METRIC_ICON: Record<DashboardMetricId, LucideIcon> = {
  students: GraduationCap,
  paid: WalletCards,
  published: FileQuestion,
  awaiting: Inbox,
};

const METRIC_TONE: Partial<Record<DashboardMetricId, string>> = {
  paid: styles.toneGreen,
  published: styles.toneAmber,
  awaiting: styles.toneGreen,
};

const AREA_ICON: Record<AuditActionArea, LucideIcon> = {
  content: FileText,
  support: MessageSquare,
  team: UsersRound,
  other: History,
};

export async function AdminDashboardView({ access, result, now }: AdminDashboardViewProps) {
  const t = await getTranslations("admin.overview");
  const tSupport = await getTranslations("admin.support");
  const format = await getFormatter();

  const summary: DashboardSummary | null = result.ok ? result.summary : null;
  const metrics = dashboardMetrics(access, summary);
  const sections = dashboardSections(access);
  const primary = dashboardPrimaryAction(access);
  const quickActions = dashboardQuickActions(access);
  const canEditContent = hasAdminPermission(access, "content.edit");

  const hasMain = sections.attention || sections.content;
  const hasAside = quickActions.length > 0 || sections.activity;

  const relative = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : format.relativeTime(date, now);
  };

  const PrimaryIcon = primary ? ACTION_ICON[primary] : null;

  return (
    <div className={styles.dashboard}>
      <header className={styles.dashHead}>
        <div className={styles.dashHeadText}>
          <h1 className={styles.dashTitle}>{t("title")}</h1>
          <p className={styles.subtitle}>{t("subtitle")}</p>
        </div>
        {primary && PrimaryIcon ? (
          <Link href={ACTION_HREF[primary]} className={styles.primaryAction}>
            <PrimaryIcon aria-hidden="true" size={18} />
            {t(`primary.${primary}`)}
          </Link>
        ) : null}
      </header>

      {!result.ok ? (
        <p className={styles.error} role="alert">
          {t("loadError")}
        </p>
      ) : null}

      {metrics.length > 0 ? (
        <section
          aria-label={t("metricsLabel")}
          className={styles.metricGrid}
          data-count={Math.min(metrics.length, 4)}
        >
          {metrics.map((metric) => (
            <MetricCard
              key={metric.id}
              metric={metric}
              label={t(`metrics.${metric.id}`)}
              hint={metricHint(metric, t)}
              unavailable={t("metrics.unavailable")}
              formatNumber={(n) => format.number(n)}
            />
          ))}
        </section>
      ) : null}

      {!hasMain && !hasAside && metrics.length === 0 ? <p className={styles.empty}>{t("noSections")}</p> : null}

      {hasMain || hasAside ? (
        <div className={cn(styles.board, hasMain && hasAside && styles.boardSplit)}>
          {hasMain ? (
            <div className={styles.column}>
              {sections.attention ? (
                <AttentionPanel summary={summary} ok={result.ok} relative={relative} t={t} tSupport={tSupport} />
              ) : null}

              {sections.content ? (
                <section className={cn(styles.card, styles.panel)} aria-labelledby="dash-content">
                  <div className={styles.panelHead}>
                    <div>
                      <h2 id="dash-content" className={styles.sectionTitle}>
                        {t("content.title")}
                      </h2>
                      <p className={styles.panelDescription}>{t("content.description")}</p>
                    </div>
                    <Link href={adminRoutes.questions} className={styles.panelLink}>
                      {t("content.manage")}
                      <ArrowRight aria-hidden="true" size={15} />
                    </Link>
                  </div>
                  {!summary ? (
                    <p className={styles.error}>{t("sectionError")}</p>
                  ) : (summary.contentBySubject ?? []).length === 0 ? (
                    <p className={styles.empty}>{t("content.empty")}</p>
                  ) : (
                    <>
                      <div className={styles.tableWrap}>
                        <table className={styles.contentTable}>
                          <caption className="sr-only">{t("content.caption")}</caption>
                          <thead>
                            <tr>
                              <th scope="col">{t("content.subject")}</th>
                              <th scope="col" className={styles.num}>
                                {t("content.published")}
                              </th>
                              <th scope="col" className={styles.num}>
                                {t("content.drafts")}
                              </th>
                              <th scope="col" className={styles.statusCol}>
                                {t("content.status")}
                              </th>
                            </tr>
                          </thead>
                          <tbody>
                            {(summary.contentBySubject ?? []).map((row) => {
                              const status = contentStatus(row);
                              return (
                                <tr key={row.id}>
                                  <th scope="row">{row.name}</th>
                                  <td className={styles.num}>{format.number(row.published)}</td>
                                  <td className={styles.num}>{format.number(row.drafts)}</td>
                                  <td className={styles.statusCol}>
                                    <span className={styles.status} data-status={status}>
                                      <span className={styles.statusDot} aria-hidden="true" />
                                      {t(`content.statusLabel.${status}`)}
                                    </span>
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                      {canEditContent && (summary.contentBySubject ?? []).every((row) => row.published + row.drafts === 0) ? (
                        <p className={styles.tableNote}>
                          <Info aria-hidden="true" size={15} />
                          <span>{t("content.startNote")}</span>
                        </p>
                      ) : null}
                    </>
                  )}
                </section>
              ) : null}
            </div>
          ) : null}

          {hasAside ? (
            <div className={styles.column}>
              {quickActions.length > 0 ? (
                <section className={cn(styles.card, styles.panel)} aria-labelledby="dash-quick">
                  <h2 id="dash-quick" className={cn(styles.sectionTitle, styles.panelTitleSpaced)}>
                    {t("quick.title")}
                  </h2>
                  <ul className={styles.quickList}>
                    {quickActions.map((id) => {
                      const Icon = ACTION_ICON[id];
                      return (
                        <li key={id}>
                          <Link href={ACTION_HREF[id]} className={styles.quickLink}>
                            <span className={styles.quickIcon} aria-hidden="true">
                              <Icon size={18} />
                            </span>
                            <span className={styles.quickText}>
                              <span className={styles.quickTitle}>{t(`quick.${id}.title`)}</span>
                              <span className={styles.quickHint}>{t(`quick.${id}.hint`)}</span>
                            </span>
                            <ChevronRight aria-hidden="true" size={16} className={styles.quickChevron} />
                          </Link>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}

              {sections.activity ? (
                <section className={cn(styles.card, styles.panel)} aria-labelledby="dash-activity">
                  <div className={styles.panelHead}>
                    <h2 id="dash-activity" className={styles.sectionTitle}>
                      {t("activity.title")}
                    </h2>
                    <Link href={adminRoutes.audit} className={styles.panelLink}>
                      {t("activity.viewAll")}
                      <ArrowRight aria-hidden="true" size={15} />
                    </Link>
                  </div>
                  {!summary ? (
                    <p className={styles.error}>{t("sectionError")}</p>
                  ) : (summary.recentActivity ?? []).length === 0 ? (
                    <p className={styles.empty}>{t("activity.empty")}</p>
                  ) : (
                    <ul className={styles.activityList}>
                      {(summary.recentActivity ?? []).slice(0, DASHBOARD_ACTIVITY_LIMIT).map((entry) => {
                        const Icon = AREA_ICON[auditActionArea(entry.action, entry.entityType)];
                        return (
                          <li key={entry.id} className={styles.activityItem}>
                            <span className={styles.activityIcon} aria-hidden="true">
                              <Icon size={15} />
                            </span>
                            <span className={styles.activityText}>
                              <span className={styles.activityLabel}>
                                {auditActionLabel(entry.action, (key) => t(`activity.${key}`))}
                              </span>
                              <span className={styles.activityMeta}>
                                {entry.actorName ?? t("activity.system")}
                                {" · "}
                                <time dateTime={entry.createdAt}>{relative(entry.createdAt)}</time>
                              </span>
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

type Translate = Awaited<ReturnType<typeof getTranslations<"admin.overview">>>;

function metricHint(metric: DashboardMetric, t: Translate) {
  if (metric.state !== "value") return t("metrics.unavailableHint");
  if (metric.id === "paid") return t("metrics.trials", { count: metric.secondary ?? 0 });
  if (metric.id === "published") return t("metrics.drafts", { count: metric.secondary ?? 0 });
  if (metric.id === "awaiting") return t("metrics.awaitingHint");
  return t("metrics.studentsHint");
}

function MetricCard({
  metric,
  label,
  hint,
  unavailable,
  formatNumber,
}: {
  metric: DashboardMetric;
  label: string;
  hint: string;
  unavailable: string;
  formatNumber: (n: number) => string;
}) {
  const Icon = METRIC_ICON[metric.id];
  return (
    <div className={cn(styles.card, styles.metricCard)}>
      <span className={cn(styles.metricIcon, METRIC_TONE[metric.id])} aria-hidden="true">
        <Icon size={18} />
      </span>
      <div className={styles.metricText}>
        <p className={styles.metricLabel}>{label}</p>
        {metric.state === "value" ? (
          <p className={styles.metricValue}>{formatNumber(metric.value)}</p>
        ) : (
          <p className={cn(styles.metricValue, styles.metricUnavailable)}>
            <span aria-hidden="true">—</span>
            <span className="sr-only">{unavailable}</span>
          </p>
        )}
        <p className={styles.metricHint}>{hint}</p>
      </div>
    </div>
  );
}

function AttentionPanel({
  summary,
  ok,
  relative,
  t,
  tSupport,
}: {
  summary: DashboardSummary | null;
  ok: boolean;
  relative: (iso: string) => string;
  t: Translate;
  tSupport: Awaited<ReturnType<typeof getTranslations<"admin.support">>>;
}) {
  const tickets = summary?.needsAttention ?? [];

  if (ok && summary && tickets.length === 0) {
    return (
      <section className={styles.calm} aria-labelledby="dash-attention">
        <span className={styles.calmIcon} aria-hidden="true">
          <CircleCheck size={20} />
        </span>
        <div className={styles.calmText}>
          <h2 id="dash-attention" className={styles.calmTitle}>
            {t("attention.emptyTitle")}
          </h2>
          <p className={styles.calmBody}>{t("attention.empty")}</p>
        </div>
        <Link href={adminRoutes.support} className={styles.panelLink}>
          {t("attention.openInbox")}
          <ArrowRight aria-hidden="true" size={15} />
        </Link>
      </section>
    );
  }

  return (
    <section className={cn(styles.card, styles.panel)} aria-labelledby="dash-attention">
      <div className={styles.panelHead}>
        <h2 id="dash-attention" className={styles.sectionTitle}>
          {t("attention.title")}
          {tickets.length > 0 ? (
            <span className={styles.countBadge}>
              <span className="sr-only">(</span>
              {tickets.length}
              <span className="sr-only">)</span>
            </span>
          ) : null}
        </h2>
        <Link href={adminRoutes.support} className={styles.panelLink}>
          {t("attention.viewAll")}
          <ArrowRight aria-hidden="true" size={15} />
        </Link>
      </div>
      {!summary ? (
        <p className={styles.error}>{t("sectionError")}</p>
      ) : (
        <ul className={styles.list}>
          {tickets.map((ticket) => (
            <li key={ticket.id} className={styles.listItem}>
              <Link href={`${adminRoutes.support}/tickets/${ticket.id}`} className={styles.rowLink}>
                <span className={styles.rowMain}>
                  <span className={cn(styles.rowTitle, styles.rowTitleWrap, "block")}>{ticket.subject}</span>
                  <span className={cn(styles.rowMeta, "block")}>
                    {t("attention.meta", {
                      reference: ticket.reference,
                      category: isTicketCategory(ticket.category) ? tSupport(`category.${ticket.category}`) : ticket.category,
                      waiting: relative(ticket.waitingSince),
                    })}
                  </span>
                </span>
                <span
                  className={cn(
                    styles.pill,
                    ticket.priority === "high" && styles.pillHigh,
                    ticket.priority === "medium" && styles.pillMedium,
                  )}
                >
                  {isTicketPriority(ticket.priority) ? tSupport(`priority.${ticket.priority}`) : ticket.priority}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
