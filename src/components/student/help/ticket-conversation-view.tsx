"use client";

import Link from "next/link";
import { useActionState, useEffect, useId, useMemo, useRef, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, Check, Copy, MessageSquare, Send } from "lucide-react";

import styles from "@/components/student/student-help.module.css";
import { formatDate } from "@/i18n/display";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { studentRoutes } from "@/lib/constants/routes";
import { replyStudentTicketAction } from "@/lib/support/ticket-actions";
import { TICKET_REPLY_MAX, type TicketReplyFormState } from "@/lib/support/ticket-schema";
import type { StudentTicketDetail } from "@/lib/support/ticket-queries";
import { canStudentReply } from "@/lib/support/ticket-status";

type Props = {
  ticket: StudentTicketDetail;
};

const initialState: TicketReplyFormState = {};

export function TicketConversationView({ ticket }: Props) {
  const t = useTranslations("student.help");
  const locale = useLocale();
  const messages = useCodedMessages();
  const [state, action, pending] = useActionState(replyStudentTicketAction, initialState);
  const formId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const replyable = canStudentReply(ticket.status);
  const [copied, setCopied] = useState(false);
  const submissionId = useMemo(
    () => state.values?.submissionId ?? crypto.randomUUID(),
    [state.values?.submissionId, state.ok],
  );
  const messageError = state.fieldErrors?.message
    ? (messages.error(state.fieldErrors.message) ?? t("fieldErrors.ticketReplyShort"))
    : null;

  useEffect(() => {
    if (state.ok && formRef.current && !pending) {
      formRef.current.reset();
    }
  }, [pending, state.ok]);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyReference() {
    try {
      await navigator.clipboard.writeText(ticket.reference);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className={styles.page}>
      <div className={styles.threadTop}>
        <Link href={studentRoutes.help} className={styles.backButton}>
          <ArrowLeft size={15} aria-hidden="true" />
          {t("backToTickets")}
        </Link>
      </div>

      <header className={styles.threadHero}>
        <div className={styles.threadHeroTop}>
          <button
            type="button"
            className={styles.refButton}
            onClick={copyReference}
            aria-label={t("copyReferenceAria", { reference: ticket.reference })}
          >
            <span className={styles.refButtonCode}>{ticket.reference}</span>
            {copied ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <Copy size={14} aria-hidden="true" />
            )}
            <span className={styles.refButtonHint}>
              {copied ? t("referenceCopied") : t("copyReference")}
            </span>
          </button>
          <StatusBadge status={ticket.status} label={t(`status.${ticket.status}`)} />
        </div>
        <h1 className={styles.threadTitle}>{ticket.subject}</h1>
        <div className={styles.threadMeta}>
          <span className={styles.threadMetaChip}>{t(`category.${ticket.category}`)}</span>
          <span>{t("updatedAt", { date: formatDate(ticket.updatedAt, locale) })}</span>
        </div>
      </header>

      <section className={styles.threadPanel} aria-label={t("conversationLabel")}>
        <div className={styles.threadPanelHead}>
          <MessageSquare size={15} aria-hidden="true" />
          <h2 className={styles.threadPanelTitle}>{t("conversationLabel")}</h2>
        </div>
        <div className={styles.conversation}>
          {ticket.messages.map((message) => (
            <article
              key={message.id}
              className={styles.message}
              data-author={message.author}
            >
              <div className={styles.messageMeta}>
                <span className={styles.messageAuthor}>
                  <span className={styles.messageAvatar} aria-hidden="true">
                    {message.author === "you" ? "Y" : "S"}
                  </span>
                  {message.author === "you" ? t("authorYou") : t("authorSupport")}
                </span>
                <time className={styles.messageTime} dateTime={message.createdAt}>
                  {formatDate(message.createdAt, locale)}
                </time>
              </div>
              <p className={styles.messageBody}>{message.body}</p>
            </article>
          ))}
        </div>
      </section>

      <section className={styles.replyPanel} aria-labelledby={`${formId}-reply-heading`}>
        <h2 id={`${formId}-reply-heading`} className={styles.replyPanelTitle}>
          {t("replyTitle")}
        </h2>

        {!replyable ? (
          <p className={styles.closedNotice}>{t("closedNotice")}</p>
        ) : (
          <form ref={formRef} className={styles.replyForm} action={action} noValidate>
            <input type="hidden" name="ticketId" value={ticket.id} />
            <input type="hidden" name="submissionId" value={submissionId} />

            {state.error ? (
              <div className={styles.errorState} role="alert">
                <p className={styles.errorTitle}>{t("formErrorTitle")}</p>
                <p className={styles.errorBody}>
                  {messages.error(state.error) ?? t("formErrorBody")}
                </p>
              </div>
            ) : null}

            <div className={styles.field}>
              <label className={styles.label} htmlFor={`${formId}-message`}>
                {t("fields.reply")}
              </label>
              <textarea
                id={`${formId}-message`}
                name="message"
                className={`${styles.textarea} ${styles.replyTextarea}`}
                defaultValue={state.values?.message ?? ""}
                maxLength={TICKET_REPLY_MAX}
                required
                disabled={pending}
                placeholder={t("fields.replyPlaceholder")}
                aria-invalid={messageError ? true : undefined}
                aria-describedby={
                  messageError ? `${formId}-message-error` : `${formId}-message-hint`
                }
              />
              <p id={`${formId}-message-hint`} className={styles.hint}>
                {t("fields.replyHint")}
              </p>
              {messageError ? (
                <p id={`${formId}-message-error`} className={styles.fieldError}>
                  {messageError}
                </p>
              ) : null}
            </div>

            <div className={styles.formActions}>
              <button type="submit" className={styles.primaryButton} disabled={pending}>
                <Send size={15} aria-hidden="true" />
                {pending ? t("sendingReply") : t("sendReply")}
              </button>
            </div>
          </form>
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
