"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ChevronRight, LifeBuoy } from "lucide-react";

import { StudentHelpNav } from "@/components/student/help/student-help-nav";
import styles from "@/components/student/student-help.module.css";
import { formatDate } from "@/i18n/display";
import { studentRoutes } from "@/lib/constants/routes";
import type {
  StudentTicketListFilter,
  StudentTicketListResult,
} from "@/lib/support/ticket-queries";
import { TICKET_STATUSES } from "@/lib/support/ticket-status";

type Props = {
  tickets: StudentTicketListResult;
};

export function StudentTicketsView({ tickets }: Props) {
  const t = useTranslations("student.help");
  const locale = useLocale();
  const totalPages = Math.max(1, Math.ceil(tickets.total / tickets.pageSize));
  const filters: StudentTicketListFilter[] = ["all", "unread", ...TICKET_STATUSES];

  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <div className={styles.headerText}>
          <h1 className={styles.title}>{t("myTickets")}</h1>
          <p className={styles.lede}>{t("myTicketsLede")}</p>
        </div>
      </header>

      <StudentHelpNav />

      <section className={styles.section} aria-labelledby="my-tickets-heading">
        <h2 id="my-tickets-heading" className="sr-only">
          {t("myTickets")}
        </h2>

        <div className={styles.toolbar}>
          <div className={styles.filters} role="navigation" aria-label={t("statusFilters")}>
            {filters.map((status) => (
              <Link
                key={status}
                href={pageHref(status, 1)}
                className={styles.filterChip}
                data-active={tickets.status === status ? "true" : "false"}
                scroll={false}
              >
                {status === "all"
                  ? t("filterAll")
                  : status === "unread"
                    ? t("filterUnread")
                    : t(`status.${status}`)}
              </Link>
            ))}
          </div>
        </div>

        {tickets.error ? (
          <div className={styles.errorState} role="alert">
            <p className={styles.errorTitle}>{t("listErrorTitle")}</p>
            <p className={styles.errorBody}>{t("listErrorBody")}</p>
            <Link href={studentRoutes.helpTickets} className={styles.secondaryButton}>
              {t("retry")}
            </Link>
          </div>
        ) : tickets.items.length === 0 ? (
          <div className={styles.emptyState}>
            <LifeBuoy size={22} aria-hidden="true" />
            <p className={styles.emptyTitle}>
              {tickets.status === "unread" ? t("emptyUnreadTitle") : t("emptyTitle")}
            </p>
            <p className={styles.emptyBody}>
              {tickets.status === "unread" ? t("emptyUnreadBody") : t("emptyBody")}
            </p>
            {tickets.status !== "unread" ? (
              <Link href={studentRoutes.helpNew} className={styles.emptySupportLink}>
                {t("contactSupport")}
              </Link>
            ) : null}
          </div>
        ) : (
          <>
            <table className={styles.ticketTable}>
              <thead>
                <tr>
                  <th scope="col">{t("columns.reference")}</th>
                  <th scope="col">{t("columns.subject")}</th>
                  <th scope="col">{t("columns.preview")}</th>
                  <th scope="col">{t("columns.status")}</th>
                  <th scope="col">{t("columns.updated")}</th>
                  <th scope="col">
                    <span className="sr-only">{t("openTicket")}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tickets.items.map((ticket) => {
                  const href = `${studentRoutes.helpTickets}/${ticket.id}`;
                  return (
                    <tr
                      key={ticket.id}
                      className={styles.ticketRow}
                      data-unread={ticket.hasUnread ? "true" : "false"}
                    >
                      <td>
                        <Link
                          href={href}
                          className={styles.ticketRowLink}
                          aria-label={t("openTicketAria", {
                            reference: ticket.reference,
                            subject: ticket.subject,
                          })}
                        >
                          <span className={styles.ticketRefChip}>{ticket.reference}</span>
                          {ticket.hasUnread ? (
                            <span className={styles.newReplyBadge}>{t("newReply")}</span>
                          ) : null}
                        </Link>
                      </td>
                      <td>
                        <span className={styles.ticketSubjectCell}>{ticket.subject}</span>
                      </td>
                      <td className={styles.previewCell}>
                        <span className={styles.previewText}>{ticket.preview ?? "—"}</span>
                        {ticket.previewAt ? (
                          <span className={styles.previewTime}>
                            {formatDate(ticket.previewAt, locale)}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        <StatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
                      </td>
                      <td>{formatDate(ticket.updatedAt, locale)}</td>
                      <td className={styles.ticketOpenCell}>
                        <span className={styles.ticketOpenHint} aria-hidden="true">
                          {t("openTicket")}
                          <ChevronRight size={14} strokeWidth={2.25} />
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            <div className={styles.ticketCards}>
              {tickets.items.map((ticket) => (
                <Link
                  key={ticket.id}
                  href={`${studentRoutes.helpTickets}/${ticket.id}`}
                  className={styles.ticketCard}
                  data-unread={ticket.hasUnread ? "true" : "false"}
                  aria-label={t("openTicketAria", {
                    reference: ticket.reference,
                    subject: ticket.subject,
                  })}
                >
                  <div className={styles.ticketCardTop}>
                    <span className={styles.ticketRefChip}>{ticket.reference}</span>
                    <div className={styles.ticketCardBadges}>
                      {ticket.hasUnread ? (
                        <span className={styles.newReplyBadge}>{t("newReply")}</span>
                      ) : null}
                      <StatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
                    </div>
                  </div>
                  <p className={styles.ticketSubject}>{ticket.subject}</p>
                  {ticket.preview ? (
                    <p className={styles.ticketPreview}>{ticket.preview}</p>
                  ) : null}
                  <div className={styles.ticketCardFooter}>
                    <div className={styles.ticketMeta}>
                      <span>{t(`category.${ticket.category}`)}</span>
                      <span>{formatDate(ticket.previewAt ?? ticket.updatedAt, locale)}</span>
                    </div>
                    <span className={styles.ticketOpenHint} aria-hidden="true">
                      {t("openTicket")}
                      <ChevronRight size={14} strokeWidth={2.25} />
                    </span>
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

function pageHref(status: StudentTicketListFilter, page: number) {
  const params = new URLSearchParams();
  if (status !== "all") {
    params.set("status", status);
  }
  if (page > 1) {
    params.set("page", String(page));
  }
  const query = params.toString();
  return query ? `${studentRoutes.helpTickets}?${query}` : studentRoutes.helpTickets;
}
