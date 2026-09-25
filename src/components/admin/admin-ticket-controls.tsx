"use client";

import { useActionState, useEffect, useId, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import {
  replyAdminTicketAction,
  updateAdminTicketAction,
} from "@/lib/support/admin-ticket-actions";
import type {
  AdminTicketReplyFormState,
  AdminTicketUpdateFormState,
} from "@/lib/support/admin-ticket-schema";
import {
  TICKET_PRIORITIES,
  TICKET_STATUSES,
  type TicketPriority,
  type TicketStatus,
} from "@/lib/support/ticket-status";

type ControlsProps = {
  ticketId: string;
  status: TicketStatus;
  priority: TicketPriority;
  expectedUpdatedAt: string;
};

const initialUpdateState: AdminTicketUpdateFormState = {};
const initialReplyState: AdminTicketReplyFormState = {};

export function AdminTicketControls({
  ticketId,
  status,
  priority,
  expectedUpdatedAt,
}: ControlsProps) {
  const t = useTranslations("admin.support");
  const messages = useCodedMessages();
  const router = useRouter();
  const formId = useId();
  const [state, action, pending] = useActionState(updateAdminTicketAction, initialUpdateState);

  useEffect(() => {
    if (state.ok) {
      router.refresh();
    }
  }, [router, state.ok]);

  const currentStatus = state.values?.status ?? status;
  const currentPriority = state.values?.priority ?? priority;

  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />

      {state.error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          <p className="font-semibold">{t("updateErrorTitle")}</p>
          <p>{messages.error(state.error) ?? t("updateErrorBody")}</p>
        </div>
      ) : null}

      {state.ok ? (
        <p className="rounded-xl border border-success/30 bg-success-soft px-3 py-2 text-sm text-success" role="status">
          {t("updateSaved")}
        </p>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">{t("fields.status")}</span>
          <Select
            id={`${formId}-status`}
            name="status"
            defaultValue={currentStatus}
            disabled={pending}
            invalid={Boolean(state.fieldErrors?.status)}
          >
            {TICKET_STATUSES.map((value) => (
              <option key={value} value={value}>
                {t(`status.${value}`)}
              </option>
            ))}
          </Select>
        </label>

        <label className="grid gap-1.5 text-sm">
          <span className="font-medium text-foreground">{t("fields.priority")}</span>
          <Select
            id={`${formId}-priority`}
            name="priority"
            defaultValue={currentPriority}
            disabled={pending}
            invalid={Boolean(state.fieldErrors?.priority)}
          >
            {TICKET_PRIORITIES.map((value) => (
              <option key={value} value={value}>
                {t(`priority.${value}`)}
              </option>
            ))}
          </Select>
        </label>
      </div>

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? t("savingControls") : t("saveControls")}
        </Button>
      </div>
    </form>
  );
}

type ReplyProps = {
  ticketId: string;
  expectedUpdatedAt: string;
  isClosed: boolean;
};

export function AdminTicketReplyComposer({ ticketId, expectedUpdatedAt, isClosed }: ReplyProps) {
  const t = useTranslations("admin.support");
  const messages = useCodedMessages();
  const router = useRouter();
  const formId = useId();
  const [state, action, pending] = useActionState(replyAdminTicketAction, initialReplyState);
  const [mode, setMode] = useState<"public" | "internal">(state.values?.mode ?? "public");
  const submissionId = useMemo(
    () => state.values?.submissionId ?? crypto.randomUUID(),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- renew after success so the next send is not an idempotent retry
    [state.values?.submissionId, state.ok],
  );

  useEffect(() => {
    if (state.ok) {
      router.refresh();
    }
  }, [router, state.ok]);

  return (
    <form action={action} className="grid gap-3" noValidate>
      <input type="hidden" name="ticketId" value={ticketId} />
      <input type="hidden" name="expectedUpdatedAt" value={expectedUpdatedAt} />
      <input type="hidden" name="submissionId" value={submissionId} />
      <input type="hidden" name="mode" value={mode} />

      {state.error ? (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-3 py-2 text-sm text-danger" role="alert">
          <p className="font-semibold">{t("replyErrorTitle")}</p>
          <p>{messages.error(state.error) ?? t("replyErrorBody")}</p>
        </div>
      ) : null}

      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium text-foreground">{t("fields.mode")}</legend>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={`inline-flex items-center rounded-full border px-3 py-1.5 text-sm font-medium ${
              mode === "public"
                ? "border-sea-blue bg-sea-blue-soft text-sea-blue-dark"
                : "border-border bg-surface text-foreground"
            }`}
            onClick={() => setMode("public")}
            disabled={pending}
          >
            {t("modePublic")}
          </button>
          <button
            type="button"
            className={`inline-flex items-center rounded-full border px-3 py-1.5 text-sm font-medium ${
              mode === "internal"
                ? "border-amber-500 bg-amber-50 text-amber-950"
                : "border-border bg-surface text-foreground"
            }`}
            onClick={() => setMode("internal")}
            disabled={pending}
          >
            {t("modeInternal")}
          </button>
        </div>
        <p className="text-xs text-muted">
          {mode === "internal" ? t("modeInternalHint") : t("modePublicHint")}
        </p>
      </fieldset>

      {isClosed && mode === "public" ? (
        <label className="flex items-start gap-2 rounded-xl border border-amber-300/60 bg-amber-50 px-3 py-2 text-sm text-amber-950">
          <input
            type="checkbox"
            name="reopenIfClosed"
            value="true"
            defaultChecked={state.values?.reopenIfClosed}
            disabled={pending}
            className="mt-1"
          />
          <span>
            <span className="font-semibold">{t("reopenLabel")}</span>
            <span className="mt-0.5 block text-xs text-amber-900/80">{t("reopenHint")}</span>
          </span>
        </label>
      ) : null}

      {mode === "internal" ? (
        <p className="rounded-xl border border-amber-300/70 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-950">
          {t("internalOnlyBanner")}
        </p>
      ) : null}

      <label className="grid gap-1.5 text-sm" htmlFor={`${formId}-message`}>
        <span className="font-medium text-foreground">{t("fields.message")}</span>
        <textarea
          id={`${formId}-message`}
          name="message"
          required
          disabled={pending}
          defaultValue={state.values?.message ?? ""}
          maxLength={4000}
          rows={5}
          className="w-full rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sea-blue"
          placeholder={mode === "internal" ? t("internalPlaceholder") : t("publicPlaceholder")}
          aria-invalid={state.fieldErrors?.message ? true : undefined}
        />
      </label>

      <div>
        <Button type="submit" disabled={pending}>
          {pending
            ? t("sending")
            : mode === "internal"
              ? t("submitInternal")
              : t("submitPublic")}
        </Button>
      </div>
    </form>
  );
}
