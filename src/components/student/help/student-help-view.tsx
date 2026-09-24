"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { LifeBuoy, Plus } from "lucide-react";

import styles from "@/components/student/student-help.module.css";
import { studentRoutes } from "@/lib/constants/routes";
import {
  filterStudentHelpFaqs,
  STUDENT_HELP_FAQ_GROUPS,
  type StudentHelpFaqGroup,
} from "@/lib/support/student-help-faqs";
import type { StudentTicketListResult } from "@/lib/support/ticket-queries";
import { TICKET_STATUSES, type TicketStatusFilter } from "@/lib/support/ticket-status";
import { formatDate } from "@/i18n/display";
import { useLocale } from "next-intl";

type Props = {
  tickets: StudentTicketListResult;
};

export function StudentHelpView({ tickets }: Props) {
  const t = useTranslations("student.help");
  const locale = useLocale();
  const [query, setQuery] = useState("");

  const faqs = useMemo(() => filterStudentHelpFaqs(query), [query]);
  const grouped = useMemo(() => {
    const map = new Map<StudentHelpFaqGroup, typeof faqs>();
    for (const group of STUDENT_HELP_FAQ_GROUPS) {
      map.set(
        group,
        faqs.filter((item) => item.group === group),
      );
    }
    return map;
  }, [faqs]);

  const totalPages = Math.max(1, Math.ceil(tickets.total / tickets.pageSize));

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>{t("howCanWeHelp")}</h1>
          <p className={styles.lede}>{t("lede")}</p>
        </div>
        <Link href={`${studentRoutes.help}/new`} className={styles.primaryButton}>
          <Plus size={16} aria-hidden="true" />
          {t("contactSupport")}
        </Link>
      </header>

      <section className={styles.section} aria-labelledby="help-centre-heading">
        <div className={styles.sectionHead}>
          <div>
            <h2 id="help-centre-heading" className={styles.sectionTitle}>
              {t("helpCentre")}
            </h2>
            <p className={styles.sectionLede}>{t("helpCentreLede")}</p>
          </div>
        </div>

        <label className={styles.searchLabel}>
          <span className={styles.searchLabelText}>{t("searchFaqs")}</span>
          <input
            type="search"
            className={styles.searchInput}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("searchPlaceholder")}
            autoComplete="off"
          />
        </label>

        {faqs.length === 0 ? (
          <p className={styles.emptyFaqs}>{t("noFaqMatches")}</p>
        ) : (
          <div className={styles.faqGroups}>
            {STUDENT_HELP_FAQ_GROUPS.map((group) => {
              const items = grouped.get(group) ?? [];
              if (items.length === 0) {
                return null;
              }
              return (
                <div key={group}>
                  <h3 className={styles.faqGroupTitle}>{t(`groups.${group}`)}</h3>
                  <div className={styles.faqList}>
                    {items.map((item) => (
                      <details key={item.id} className={styles.faqItem}>
                        <summary className={styles.faqSummary}>
                          {t(`faq.${item.copyKey}.q`)}
                        </summary>
                        <div className={styles.faqBody}>
                          <p>{t(`faq.${item.copyKey}.a`)}</p>
                          {item.links?.length ? (
                            <div className={styles.faqLinks}>
                              {item.links.map((link) => (
                                <Link key={link.href} href={link.href} className={styles.faqLink}>
                                  {t(`links.${link.labelKey}`)}
                                </Link>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      </details>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <section className={styles.section} aria-labelledby="my-tickets-heading">
        <div className={styles.sectionHead}>
          <div>
            <h2 id="my-tickets-heading" className={styles.sectionTitle}>
              {t("myTickets")}
            </h2>
            <p className={styles.sectionLede}>{t("myTicketsLede")}</p>
          </div>
          <Link href={`${studentRoutes.help}/new`} className={styles.secondaryButton}>
            {t("newTicket")}
          </Link>
        </div>

        <div className={styles.toolbar}>
          <div className={styles.filters} role="navigation" aria-label={t("statusFilters")}>
            {(["all", ...TICKET_STATUSES] as TicketStatusFilter[]).map((status) => {
              const href =
                status === "all"
                  ? studentRoutes.help
                  : `${studentRoutes.help}?status=${status}`;
              return (
                <Link
                  key={status}
                  href={href}
                  className={styles.filterChip}
                  data-active={tickets.status === status ? "true" : "false"}
                  scroll={false}
                >
                  {status === "all" ? t("filterAll") : t(`status.${status}`)}
                </Link>
              );
            })}
          </div>
        </div>

        {tickets.error ? (
          <div className={styles.errorState} role="alert">
            <p className={styles.errorTitle}>{t("listErrorTitle")}</p>
            <p className={styles.errorBody}>{t("listErrorBody")}</p>
            <Link href={studentRoutes.help} className={styles.secondaryButton}>
              {t("retry")}
            </Link>
          </div>
        ) : tickets.items.length === 0 ? (
          <div className={styles.emptyState}>
            <LifeBuoy size={22} aria-hidden="true" />
            <p className={styles.emptyTitle}>{t("emptyTitle")}</p>
            <p className={styles.emptyBody}>{t("emptyBody")}</p>
            <Link href={`${studentRoutes.help}/new`} className={styles.primaryButton}>
              {t("contactSupport")}
            </Link>
          </div>
        ) : (
          <>
            <table className={styles.ticketTable}>
              <thead>
                <tr>
                  <th scope="col">{t("columns.reference")}</th>
                  <th scope="col">{t("columns.subject")}</th>
                  <th scope="col">{t("columns.category")}</th>
                  <th scope="col">{t("columns.status")}</th>
                  <th scope="col">{t("columns.updated")}</th>
                </tr>
              </thead>
              <tbody>
                {tickets.items.map((ticket) => (
                  <tr key={ticket.id}>
                    <td>
                      <Link
                        href={`${studentRoutes.help}/tickets/${ticket.id}`}
                        className={styles.ticketLink}
                      >
                        {ticket.reference}
                      </Link>
                    </td>
                    <td>{ticket.subject}</td>
                    <td>{t(`category.${ticket.category}`)}</td>
                    <td>
                      <StatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
                    </td>
                    <td>{formatDate(ticket.updatedAt, locale)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className={styles.ticketCards}>
              {tickets.items.map((ticket) => (
                <Link
                  key={ticket.id}
                  href={`${studentRoutes.help}/tickets/${ticket.id}`}
                  className={styles.ticketCard}
                >
                  <div className={styles.ticketCardTop}>
                    <span className={styles.ticketRef}>{ticket.reference}</span>
                    <StatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
                  </div>
                  <p className={styles.ticketSubject}>{ticket.subject}</p>
                  <div className={styles.ticketMeta}>
                    <span>{t(`category.${ticket.category}`)}</span>
                    <span>{formatDate(ticket.updatedAt, locale)}</span>
                  </div>
                </Link>
              ))}
            </div>

            {totalPages > 1 ? (
              <div className={styles.pagination}>
                <p className={styles.pageInfo}>
                  {t("pageInfo", { page: tickets.page, totalPages, total: tickets.total })}
                </p>
                <div className={styles.toolbar}>
                  {tickets.page > 1 ? (
                    <Link
                      href={pageHref(tickets.status, tickets.page - 1)}
                      className={styles.secondaryButton}
                    >
                      {t("previousPage")}
                    </Link>
                  ) : null}
                  {tickets.page < totalPages ? (
                    <Link
                      href={pageHref(tickets.status, tickets.page + 1)}
                      className={styles.secondaryButton}
                    >
                      {t("nextPage")}
                    </Link>
                  ) : null}
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}

function StatusBadge({ status, label }: { status: string; label: string }) {
  const className =
    status === "open"
      ? styles.badgeOpen
      : status === "in_progress"
        ? styles.badgeIn_progress
        : status === "waiting"
          ? styles.badgeWaiting
          : status === "resolved"
            ? styles.badgeResolved
            : styles.badgeClosed;

  return <span className={`${styles.badge} ${className}`}>{label}</span>;
}

function pageHref(status: TicketStatusFilter, page: number) {
  const params = new URLSearchParams();
  if (status !== "all") {
    params.set("status", status);
  }
  if (page > 1) {
    params.set("page", String(page));
  }
  const query = params.toString();
  return query ? `${studentRoutes.help}?${query}` : studentRoutes.help;
}
