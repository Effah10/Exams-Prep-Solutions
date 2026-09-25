"use client";

import Link from "next/link";
import { useActionState, useId, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { ArrowLeft, CheckCircle2, LifeBuoy, Send } from "lucide-react";

import { Select } from "@/components/ui/select";
import styles from "@/components/student/student-help.module.css";
import { studentRoutes } from "@/lib/constants/routes";
import { createStudentTicketAction } from "@/lib/support/ticket-actions";
import {
  TICKET_MESSAGE_MAX,
  TICKET_SUBJECT_MAX,
  type TicketFormState,
} from "@/lib/support/ticket-schema";
import { TICKET_CATEGORIES } from "@/lib/support/ticket-status";
import { useCodedMessages } from "@/i18n/use-coded-messages";

type Props = {
  fullName: string;
  email: string;
};

const initialState: TicketFormState = {};

export function TicketCreateForm({ fullName, email }: Props) {
  const t = useTranslations("student.help");
  const messages = useCodedMessages();
  const [state, action, pending] = useActionState(createStudentTicketAction, initialState);
  const formId = useId();
  const submissionId = useMemo(
    () => state.values?.submissionId ?? crypto.randomUUID(),
    [state.values?.submissionId],
  );
  const [subjectLen, setSubjectLen] = useState((state.values?.subject ?? "").length);
  const [messageLen, setMessageLen] = useState((state.values?.message ?? "").length);
  const initials = useMemo(() => initialsFromName(fullName), [fullName]);

  if (state.reference && state.ticketId) {
    const conversationHref = `${studentRoutes.helpTickets}/${state.ticketId}`;
    return (
      <div className={styles.page}>
        <div className={styles.threadTop}>
          <Link href={studentRoutes.helpTickets} className={styles.backButton}>
            <ArrowLeft size={15} aria-hidden="true" />
            {t("backToHelp")}
          </Link>
        </div>
        <div className={styles.createSuccess} role="status">
          <div className={styles.createSuccessBanner} aria-hidden="true" />
          <span className={styles.createSuccessIcon}>
            <CheckCircle2 size={28} strokeWidth={2} />
          </span>
          <div className={styles.createSuccessCopy}>
            <p className={styles.successTitle}>{t("createSuccessTitle")}</p>
            <p className={styles.successBody}>{t("createSuccessBody")}</p>
          </div>
          <Link
            href={conversationHref}
            className={styles.createSuccessRefButton}
            aria-label={t("openReferenceAria", { reference: state.reference })}
          >
            <span className={styles.createSuccessRefLabel}>{t("yourReference")}</span>
            <span className={styles.createSuccessRefCode}>{state.reference}</span>
            <span className={styles.createSuccessRefCta}>{t("viewConversation")}</span>
          </Link>
          <div className={styles.createSuccessActions}>
            <Link href={conversationHref} className={styles.primaryButton}>
              {t("viewConversation")}
            </Link>
            <Link href={studentRoutes.helpTickets} className={styles.secondaryButton}>
              {t("backToHelp")}
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const categoryError = fieldMessage(state.fieldErrors?.category, messages, t);
  const subjectError = fieldMessage(state.fieldErrors?.subject, messages, t);
  const messageError = fieldMessage(state.fieldErrors?.message, messages, t);

  return (
    <div className={styles.page}>
      <Link href={studentRoutes.helpTickets} className={styles.backButton}>
        <ArrowLeft size={15} aria-hidden="true" />
        {t("backToHelp")}
      </Link>

      <div className={styles.createShell}>
        <header className={styles.createHero}>
          <div className={styles.createHeroGlow} aria-hidden="true" />
          <div className={styles.createHeroMain}>
            <p className={styles.createEyebrow}>
              <LifeBuoy size={14} aria-hidden="true" />
              {t("createEyebrow")}
            </p>
            <h1 className={styles.createTitle}>{t("newTicketTitle")}</h1>
            <p className={styles.createLede}>{t("newTicketLede")}</p>
          </div>

          <div className={styles.identityCard}>
            <span className={styles.identityAvatar} aria-hidden="true">
              {initials}
            </span>
            <div className={styles.identityCopy}>
              <p className={styles.identityLabel}>{t("sendingAs")}</p>
              <p className={styles.identityName}>{fullName}</p>
              <p className={styles.identityEmail}>{email || "—"}</p>
            </div>
          </div>
        </header>

        <div className={styles.createBody}>
          <form className={styles.createForm} action={action} noValidate>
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
              <label className={styles.label} htmlFor={`${formId}-category`}>
                {t("fields.category")}
              </label>
              <Select
                id={`${formId}-category`}
                name="category"
                className={styles.createSelect}
                defaultValue={state.values?.category ?? ""}
                required
                disabled={pending}
                invalid={Boolean(categoryError)}
                aria-describedby={categoryError ? `${formId}-category-error` : undefined}
              >
                <option value="" disabled>
                  {t("fields.categoryPlaceholder")}
                </option>
                {TICKET_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {t(`category.${category}`)}
                  </option>
                ))}
              </Select>
              {categoryError ? (
                <p id={`${formId}-category-error`} className={styles.fieldError}>
                  {categoryError}
                </p>
              ) : null}
            </div>

            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label className={styles.label} htmlFor={`${formId}-subject`}>
                  {t("fields.subject")}
                </label>
                <span className={styles.charCount} aria-live="polite">
                  {subjectLen}/{TICKET_SUBJECT_MAX}
                </span>
              </div>
              <input
                id={`${formId}-subject`}
                name="subject"
                className={styles.input}
                defaultValue={state.values?.subject ?? ""}
                maxLength={TICKET_SUBJECT_MAX}
                required
                disabled={pending}
                placeholder={t("fields.subjectPlaceholder")}
                aria-invalid={subjectError ? true : undefined}
                aria-describedby={
                  subjectError ? `${formId}-subject-error` : `${formId}-subject-hint`
                }
                onInput={(event) => setSubjectLen(event.currentTarget.value.length)}
              />
              <p id={`${formId}-subject-hint`} className={styles.hint}>
                {t("fields.subjectHint")}
              </p>
              {subjectError ? (
                <p id={`${formId}-subject-error`} className={styles.fieldError}>
                  {subjectError}
                </p>
              ) : null}
            </div>

            <div className={styles.field}>
              <div className={styles.labelRow}>
                <label className={styles.label} htmlFor={`${formId}-message`}>
                  {t("fields.message")}
                </label>
                <span className={styles.charCount} aria-live="polite">
                  {messageLen}/{TICKET_MESSAGE_MAX}
                </span>
              </div>
              <textarea
                id={`${formId}-message`}
                name="message"
                className={`${styles.textarea} ${styles.createTextarea}`}
                defaultValue={state.values?.message ?? ""}
                maxLength={TICKET_MESSAGE_MAX}
                required
                disabled={pending}
                placeholder={t("fields.messagePlaceholder")}
                aria-invalid={messageError ? true : undefined}
                aria-describedby={
                  messageError ? `${formId}-message-error` : `${formId}-message-hint`
                }
                onInput={(event) => setMessageLen(event.currentTarget.value.length)}
              />
              <p id={`${formId}-message-hint`} className={styles.hint}>
                {t("fields.messageHint")}
              </p>
              {messageError ? (
                <p id={`${formId}-message-error`} className={styles.fieldError}>
                  {messageError}
                </p>
              ) : null}
            </div>

            <div className={styles.createActions}>
              <button type="submit" className={styles.primaryButton} disabled={pending}>
                <Send size={15} aria-hidden="true" />
                {pending ? t("submitting") : t("submitTicket")}
              </button>
              <Link href={studentRoutes.helpTickets} className={styles.secondaryButton}>
                {t("cancel")}
              </Link>
            </div>
          </form>

          <aside className={styles.createAside} aria-label={t("createTipsTitle")}>
            <p className={styles.createAsideTitle}>{t("createTipsTitle")}</p>
            <ul className={styles.createTipList}>
              <li>{t("createTips.one")}</li>
              <li>{t("createTips.two")}</li>
              <li>{t("createTips.three")}</li>
            </ul>
          </aside>
        </div>
      </div>
    </div>
  );
}

function initialsFromName(name: string) {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  if (parts.length === 0) {
    return "?";
  }
  return parts.map((part) => part.charAt(0).toUpperCase()).join("");
}

function fieldMessage(
  code: string | undefined,
  _messages: ReturnType<typeof useCodedMessages>,
  t: ReturnType<typeof useTranslations>,
) {
  if (!code) {
    return null;
  }
  return t(`fieldErrors.${code}` as "fieldErrors.ticketSubjectShort");
}
