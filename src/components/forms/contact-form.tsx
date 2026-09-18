"use client";

import { ArrowRight, Check } from "lucide-react";
import { useActionState, useEffect, useId, useMemo, useState, useSyncExternalStore } from "react";
import { useLocale, useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { submitContactEnquiryAction } from "@/lib/support/actions";
import {
  CONTACT_TOPICS,
  topicNeedsPageReference,
  topicNeedsTransactionReference,
  type ContactTopic,
} from "@/lib/support/topics";
import { contactSchema, type ContactFormState } from "@/lib/validators/support";
import { cn } from "@/utils/cn";

import styles from "@/components/public/contact-page.module.css";

const DRAFT_KEY = "eps-contact-draft";
const FIELD_ORDER = ["fullName", "email", "topic", "transactionReference", "pageOrQuestionRef", "message"] as const;

const initialState: ContactFormState = {};
const draftListeners = new Set<() => void>();
let memoryDraft: Draft | null | undefined;

type Draft = {
  fullName: string;
  email: string;
  topic: string;
  message: string;
  transactionReference: string;
  pageOrQuestionRef: string;
};

type ContactFormProps = {
  initialName?: string;
  initialEmail?: string;
};

function emptyDraft(initialName = "", initialEmail = ""): Draft {
  return {
    fullName: initialName,
    email: initialEmail,
    topic: "",
    message: "",
    transactionReference: "",
    pageOrQuestionRef: "",
  };
}

function readDraft(): Draft | null {
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    return raw ? (JSON.parse(raw) as Draft) : null;
  } catch {
    return null;
  }
}

function subscribeDraft(listener: () => void) {
  draftListeners.add(listener);
  return () => {
    draftListeners.delete(listener);
  };
}

function getDraftSnapshot() {
  if (memoryDraft === undefined) {
    memoryDraft = readDraft();
  }

  return memoryDraft;
}

function writeDraft(next: Draft | null) {
  memoryDraft = next;

  try {
    if (next) {
      sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next));
    } else {
      sessionStorage.removeItem(DRAFT_KEY);
    }
  } catch {
    /* ignore quota / private-mode failures */
  }

  draftListeners.forEach((listener) => listener());
}

function clearDraftQuietly() {
  memoryDraft = null;

  try {
    sessionStorage.removeItem(DRAFT_KEY);
  } catch {
    /* ignore */
  }
}

export function ContactForm({ initialName = "", initialEmail = "" }: ContactFormProps) {
  const t = useTranslations("public.contact");
  const locale = useLocale();
  const messages = useCodedMessages();
  const [state, formAction, pending] = useActionState(submitContactEnquiryAction, initialState);
  const [clientErrors, setClientErrors] = useState<ContactFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [dismissedReference, setDismissedReference] = useState<string | null>(null);
  const [submissionId, setSubmissionId] = useState("");
  const storedDraft = useSyncExternalStore(subscribeDraft, getDraftSnapshot, () => null);
  const statusId = useId();
  const prefill = useMemo(() => emptyDraft(initialName, initialEmail), [initialEmail, initialName]);
  const draft = storedDraft ?? prefill;
  const topic = (isTopic(draft.topic) ? draft.topic : "") as ContactTopic | "";
  const showTransaction = topic ? topicNeedsTransactionReference(topic) : false;
  const showPageRef = topic ? topicNeedsPageReference(topic) : false;
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const reference = state.reference && state.reference !== dismissedReference ? state.reference : null;
  const errorMessage = messages.error(clientError ?? (reference ? undefined : state.error));

  useEffect(() => {
    if (state.reference && state.reference !== dismissedReference) {
      clearDraftQuietly();
    }
  }, [dismissedReference, state.reference]);

  useEffect(() => {
    if (!fieldErrors) {
      return;
    }

    const first = FIELD_ORDER.find((name) => fieldErrors[name]?.length);
    if (first) {
      document.getElementById(first)?.focus();
    }
  }, [fieldErrors]);

  const update = (name: keyof Draft, value: string) => {
    writeDraft({ ...draft, [name]: value });
  };

  const resetForm = () => {
    if (state.reference) {
      setDismissedReference(state.reference);
    }
    setClientError(undefined);
    setClientErrors(undefined);
    setSubmissionId(crypto.randomUUID());
    writeDraft(prefill);
  };

  const describedBy = useMemo(() => {
    return (id: string, extra?: string) => {
      const error = messages.field(fieldErrors, id) ? `${id}-error` : undefined;
      return [error, extra].filter(Boolean).join(" ") || undefined;
    };
  }, [fieldErrors, messages]);

  if (reference) {
    return (
      <div className={styles.success} role="status">
        <span className={styles.successMark} aria-hidden="true">
          <Check strokeWidth={3} />
        </span>
        <h2 className={styles.successTitle}>{t("success.title")}</h2>
        <p className={styles.successBody}>{t("success.body")}</p>
        <p className={styles.successRef}>
          {t.rich("success.reference", { reference, strong: (chunks) => <strong>{chunks}</strong> })}
        </p>
        <Button type="button" variant="brand" shape="pill" onClick={resetForm}>
          {t("success.another")}
        </Button>
      </div>
    );
  }

  return (
    <form
      className={styles.fields}
      action={formAction}
      noValidate
      onReset={(event) => {
        event.preventDefault();
      }}
      onSubmit={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }

        const id = submissionId || crypto.randomUUID();
        if (!submissionId) {
          setSubmissionId(id);
        }
        const submissionField = event.currentTarget.elements.namedItem("submissionId");
        if (submissionField instanceof HTMLInputElement) {
          submissionField.value = id;
        }

        const parsed = contactSchema.safeParse({
          fullName: draft.fullName,
          email: draft.email,
          topic: draft.topic,
          message: draft.message,
          transactionReference: draft.transactionReference,
          pageOrQuestionRef: draft.pageOrQuestionRef,
          locale,
          submissionId: id,
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("formInvalid");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      <input type="hidden" name="locale" value={locale} />
      <input type="hidden" name="submissionId" defaultValue={submissionId} />
      <div className={styles.honeypot} hidden aria-hidden="true">
        <input
          id="companyWebsite"
          name="companyWebsite"
          tabIndex={-1}
          autoComplete="off"
          aria-hidden="true"
          aria-label={t("honeypot")}
        />
      </div>

      {errorMessage ? <Alert variant="error">{errorMessage}</Alert> : null}
      <p id={statusId} className={styles.live} aria-live="polite">
        {pending ? t("sending") : errorMessage ? errorMessage : ""}
      </p>

      <Field id="fullName" label={t("fullName")} required error={messages.field(fieldErrors, "fullName")}>
        <Input
          id="fullName"
          name="fullName"
          value={draft.fullName}
          onChange={(event) => update("fullName", event.target.value)}
          autoComplete="name"
          required
          maxLength={80}
          placeholder={t("fullNamePlaceholder")}
          invalid={Boolean(messages.field(fieldErrors, "fullName"))}
          aria-describedby={describedBy("fullName")}
        />
      </Field>

      <Field id="email" label={t("email")} required error={messages.field(fieldErrors, "email")}>
        <Input
          id="email"
          name="email"
          type="email"
          value={draft.email}
          onChange={(event) => update("email", event.target.value)}
          autoComplete="email"
          required
          maxLength={254}
          placeholder={t("emailPlaceholder")}
          invalid={Boolean(messages.field(fieldErrors, "email"))}
          aria-describedby={describedBy("email")}
        />
      </Field>

      <Field id="topic" label={t("topic")} required error={messages.field(fieldErrors, "topic")}>
        <Select
          id="topic"
          name="topic"
          value={draft.topic}
          onChange={(event) => update("topic", event.target.value)}
          required
          invalid={Boolean(messages.field(fieldErrors, "topic"))}
          aria-describedby={describedBy("topic")}
        >
          <option value="">{t("topicPlaceholder")}</option>
          {CONTACT_TOPICS.map((id) => (
            <option key={id} value={id}>
              {t(`topics.${id}`)}
            </option>
          ))}
        </Select>
      </Field>

      <div
        className={cn(styles.fold, showTransaction && styles.foldOpen)}
        inert={!showTransaction}
        aria-hidden={!showTransaction}
      >
        <div className={styles.foldInner}>
          <Field
            id="transactionReference"
            label={t("transactionReference")}
            optionalLabel={t("optional")}
            error={messages.field(fieldErrors, "transactionReference")}
          >
            <Input
              id="transactionReference"
              name="transactionReference"
              value={draft.transactionReference}
              onChange={(event) => update("transactionReference", event.target.value)}
              maxLength={80}
              placeholder={t("transactionPlaceholder")}
              autoComplete="off"
              disabled={!showTransaction}
              tabIndex={showTransaction ? undefined : -1}
              invalid={Boolean(messages.field(fieldErrors, "transactionReference"))}
            />
          </Field>
        </div>
      </div>

      <div
        className={cn(styles.fold, showPageRef && styles.foldOpen)}
        inert={!showPageRef}
        aria-hidden={!showPageRef}
      >
        <div className={styles.foldInner}>
          <Field
            id="pageOrQuestionRef"
            label={t("pageOrQuestionRef")}
            optionalLabel={t("optional")}
            error={messages.field(fieldErrors, "pageOrQuestionRef")}
          >
            <Input
              id="pageOrQuestionRef"
              name="pageOrQuestionRef"
              value={draft.pageOrQuestionRef}
              onChange={(event) => update("pageOrQuestionRef", event.target.value)}
              maxLength={200}
              placeholder={t("pagePlaceholder")}
              autoComplete="off"
              disabled={!showPageRef}
              tabIndex={showPageRef ? undefined : -1}
              invalid={Boolean(messages.field(fieldErrors, "pageOrQuestionRef"))}
            />
          </Field>
        </div>
      </div>

      <Field id="message" label={t("message")} required error={messages.field(fieldErrors, "message")}>
        <Textarea
          id="message"
          name="message"
          value={draft.message}
          onChange={(event) => update("message", event.target.value)}
          required
          maxLength={2000}
          placeholder={t("messagePlaceholder")}
          invalid={Boolean(messages.field(fieldErrors, "message"))}
          aria-describedby={describedBy("message", "message-notice")}
        />
      </Field>

      <p id="message-notice" className={styles.notice}>
        {t("safety")}
      </p>

      <div className={styles.submitRow}>
        <Button type="submit" variant="brand" shape="pill" className={styles.submit} pending={pending} pendingLabel={t("sending")}>
          {t("send")}
          <ArrowRight aria-hidden="true" size={16} className={styles.submitIcon} />
        </Button>
      </div>
    </form>
  );
}

function isTopic(value: string): value is ContactTopic {
  return (CONTACT_TOPICS as readonly string[]).includes(value);
}
