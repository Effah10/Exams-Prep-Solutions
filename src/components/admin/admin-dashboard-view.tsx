import {
  BookOpen,
  FilePlus2,
  FileQuestion,
  GraduationCap,
  Inbox,
  LifeBuoy,
  ScrollText,
  UserPlus,
  WalletCards,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";

import type { DashboardResult } from "@/lib/admin/dashboard";
import { isKnownAuditAction } from "@/lib/admin/dashboard-summary";
import { canManageTeam, hasAdminPermission, type AdminAccess } from "@/lib/admin/permissions";
import { adminRoutes } from "@/lib/constants/routes";
import { isTicketCategory, isTicketPriority } from "@/lib/support/ticket-status";
import { cn } from "@/utils/cn";
import styles from "@/components/admin/admin-dashboard.module.css";

type AdminDashboardViewProps = {
  fullName: string;
  roleLine: string;
  access: AdminAccess;
  result: DashboardResult;
  now: Date;
};

type Shortcut = { href: string; label: string; icon: LucideIcon };

export async function AdminDashboardView({ fullName, roleLine, access, result, now }: AdminDashboardViewProps) {
  const t = await getTranslations("admin.overview");
  const tSupport = await getTranslations("admin.support");
  const format = await getFormatter();

  const summary = result.ok ? result.summary : {};
  const can = (permission: Parameters<typeof hasAdminPermission>[1]) => hasAdminPermission(access, permission);

  const shortcuts: Shortcut[] = [];
  if (can("content.edit")) shortcuts.push({ href: adminRoutes.questionNew, label: t("shortcuts.addQuestion"), icon: FilePlus2 });
  if (can("content.view")) shortcuts.push({ href: adminRoutes.subjects, label: t("shortcuts.subjects"), icon: BookOpen });
  if (can("support.view")) shortcuts.push({ href: adminRoutes.support, label: t("shortcuts.support"), icon: LifeBuoy });
  if (canManageTeam(access)) shortcuts.push({ href: adminRoutes.team, label: t("shortcuts.team"), icon: UserPlus });
  if (can("audit.view")) shortcuts.push({ href: adminRoutes.audit, label: t("shortcuts.audit"), icon: ScrollText });

  const showAttention = can("support.view");
  const showContent = can("content.view");
  const showActivity = can("audit.view");
  const hasAnySection = showAttention || showContent || showActivity || can("students.view") || can("payments.view");

  const relative = (iso: string) => {
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? "" : format.relativeTime(date, now);
  };

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("title")}</h1>
          <p className={styles.subtitle}>{t("subtitle", { name: fullName, role: roleLine })}</p>
        </div>
      </header>

      {!result.ok ? (
        <p className={styles.error} role="alert">
          {t("loadError")}
        </p>
      ) : null}

      {result.ok ? (
        <section aria-label={t("metricsLabel")} className={styles.metrics}>
          {summary.registeredStudents !== undefined ? (
            <Metric icon={GraduationCap} label={t("metrics.students")} value={format.number(summary.registeredStudents)} />
          ) : null}
          {summary.activePaidSubscriptions !== undefined ? (
            <Metric
              icon={WalletCards}
              tone="green"
              label={t("metrics.paid")}
              value={format.number(summary.activePaidSubscriptions)}
              hint={t("metrics.trials", { count: summary.activeTrials ?? 0 })}
            />
          ) : null}
          {summary.publishedQuestions !== undefined ? (
            <Metric
              icon={FileQuestion}
              label={t("metrics.published")}
              value={format.number(summary.publishedQuestions)}
              hint={t("metrics.drafts", { count: summary.draftQuestions ?? 0 })}
              href={adminRoutes.questions}
              linkLabel={t("metrics.openQuestions")}
            />
          ) : null}
          {summary.awaitingStaffReply !== undefined ? (
            <Metric
              icon={Inbox}
              tone="amber"
              label={t("metrics.awaiting")}
              value={format.number(summary.awaitingStaffReply)}
              hint={t("metrics.awaitingHint")}
              href={adminRoutes.support}
              linkLabel={t("metrics.openInbox")}
            />
          ) : null}
        </section>
      ) : null}

      {!hasAnySection ? <p className={styles.empty}>{t("noSections")}</p> : null}

      {showAttention || shortcuts.length > 0 ? (
        <div className={styles.columns}>
          {showAttention ? (
            <section className={cn(styles.card, styles.section)} aria-labelledby="dash-attention">
              <div className={styles.sectionHead}>
                <h2 id="dash-attention" className={styles.sectionTitle}>
                  {t("attention.title")}
                </h2>
                <Link href={adminRoutes.support} className={styles.sectionLink}>
                  {t("attention.viewAll")}
                </Link>
              </div>
              {!result.ok ? (
                <p className={styles.error}>{t("sectionError")}</p>
              ) : (summary.needsAttention ?? []).length === 0 ? (
                <p className={styles.empty}>{t("attention.empty")}</p>
              ) : (
                <ul className={styles.list}>
                  {(summary.needsAttention ?? []).map((ticket) => (
                    <li key={ticket.id} className={styles.listItem}>
                      <Link href={`${adminRoutes.support}/tickets/${ticket.id}`} className={styles.rowLink}>
                        <span className={styles.rowMain}>
                          <span className={cn(styles.rowTitle, "block")}>{ticket.subject}</span>
                          <span className={cn(styles.rowMeta, "block")}>
                            {t("attention.meta", {
                              reference: ticket.reference,
                              category: isTicketCategory(ticket.category)
                                ? tSupport(`category.${ticket.category}`)
                                : ticket.category,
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
          ) : null}

          {shortcuts.length > 0 ? (
            <section className={cn(styles.card, styles.section)} aria-labelledby="dash-shortcuts">
              <div className={styles.sectionHead}>
                <h2 id="dash-shortcuts" className={styles.sectionTitle}>
                  {t("shortcuts.title")}
                </h2>
              </div>
              <div className={styles.shortcuts}>
                {shortcuts.map((shortcut) => {
                  const Icon = shortcut.icon;
                  return (
                    <Link key={shortcut.href} href={shortcut.href} className={styles.shortcut}>
                      <span className={styles.shortcutIcon}>
                        <Icon aria-hidden="true" size={18} />
                      </span>
                      {shortcut.label}
                    </Link>
                  );
                })}
              </div>
            </section>
          ) : null}
        </div>
      ) : null}

      {showContent || showActivity ? (
        <div className={styles.columns}>
          {showContent ? (
            <section className={cn(styles.card, styles.section)} aria-labelledby="dash-content">
              <div className={styles.sectionHead}>
                <h2 id="dash-content" className={styles.sectionTitle}>
                  {t("content.title")}
                </h2>
                <Link href={adminRoutes.questions} className={styles.sectionLink}>
                  {t("content.manage")}
                </Link>
              </div>
              {!result.ok ? (
                <p className={styles.error}>{t("sectionError")}</p>
              ) : (summary.contentBySubject ?? []).length === 0 ? (
                <p className={styles.empty}>{t("content.empty")}</p>
              ) : (
                <ContentTable summary={summary} labels={{
                  subject: t("content.subject"),
                  published: t("content.published"),
                  drafts: t("content.drafts"),
                  share: t("content.share"),
                  caption: t("content.caption"),
                }} format={(n) => format.number(n)} />
              )}
            </section>
          ) : null}

          {showActivity ? (
            <section className={cn(styles.card, styles.section)} aria-labelledby="dash-activity">
              <div className={styles.sectionHead}>
                <h2 id="dash-activity" className={styles.sectionTitle}>
                  {t("activity.title")}
                </h2>
                <Link href={adminRoutes.audit} className={styles.sectionLink}>
                  {t("activity.viewAll")}
                </Link>
              </div>
              {!result.ok ? (
                <p className={styles.error}>{t("sectionError")}</p>
              ) : (summary.recentActivity ?? []).length === 0 ? (
                <p className={styles.empty}>{t("activity.empty")}</p>
              ) : (
                <ul className={styles.list}>
                  {(summary.recentActivity ?? []).map((entry) => (
                    <li key={entry.id} className={cn(styles.listItem, styles.staticRow)}>
                      <span className={styles.activityDot} aria-hidden="true" />
                      <span className={styles.rowMain}>
                        <span className={cn(styles.rowTitle, "block")}>
                          {isKnownAuditAction(entry.action) ? t(`activity.actions.${entry.action}`) : entry.action}
                        </span>
                        <span className={cn(styles.rowMeta, "block")}>
                          {entry.actorName ?? t("activity.system")}
                        </span>
                      </span>
                      <time className={styles.activityTime} dateTime={entry.createdAt}>
                        {relative(entry.createdAt)}
                      </time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  hint,
  href,
  linkLabel,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  hint?: string;
  href?: string;
  linkLabel?: string;
  tone?: "green" | "amber";
}) {
  return (
    <div className={cn(styles.card, styles.metric)}>
      <span
        className={cn(styles.metricIcon, tone === "green" && styles.metricIconGreen, tone === "amber" && styles.metricIconAmber)}
        aria-hidden="true"
      >
        <Icon size={20} />
      </span>
      <div className={styles.metricBody}>
        <p className={styles.metricLabel}>{label}</p>
        <p className={styles.metricValue}>{value}</p>
        {hint ? <p className={styles.metricHint}>{hint}</p> : null}
        {href && linkLabel ? (
          <Link href={href} className={styles.metricLink}>
            {linkLabel}
          </Link>
        ) : null}
      </div>
    </div>
  );
}

function ContentTable({
  summary,
  labels,
  format,
}: {
  summary: NonNullable<Extract<DashboardResult, { ok: true }>["summary"]>;
  labels: { subject: string; published: string; drafts: string; share: string; caption: string };
  format: (n: number) => string;
}) {
  const rows = summary.contentBySubject ?? [];
  const max = Math.max(1, ...rows.map((row) => row.published));

  return (
    <table className={styles.table}>
      <caption className="sr-only">{labels.caption}</caption>
      <thead>
        <tr>
          <th scope="col">{labels.subject}</th>
          <th scope="col" className={styles.num}>
            {labels.published}
          </th>
          <th scope="col" className={styles.num}>
            {labels.drafts}
          </th>
          <th scope="col" className={styles.shareCol}>
            <span className="sr-only">{labels.share}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>{row.name}</td>
            <td className={styles.num}>{format(row.published)}</td>
            <td className={styles.num}>{format(row.drafts)}</td>
            <td className={styles.shareCol} aria-hidden="true">
              <span className={styles.share}>
                <span className={styles.shareFill} style={{ width: `${Math.round((row.published / max) * 100)}%` }} />
              </span>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
