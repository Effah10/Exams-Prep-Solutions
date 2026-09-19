"use client";

import { useActionState, useEffect, useState } from "react";
import { ArrowRight, KeyRound, Mail } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { forgotPasswordAction } from "@/lib/auth/actions";
import type { RecoveryPortal } from "@/lib/auth/recovery";
import { adminRoutes, authRoutes } from "@/lib/constants/routes";
import { forgotPasswordSchema, type AuthFormState } from "@/lib/validators/auth";
import { cn } from "@/utils/cn";
import styles from "@/components/forms/login-form.module.css";

const initialState: AuthFormState = {};
const RESEND_COOLDOWN_SECONDS = 60;

type ForgotPasswordFormProps = {
  portal?: RecoveryPortal;
  notice?: string;
};

export function ForgotPasswordForm({ portal = "student", notice }: ForgotPasswordFormProps) {
  const [state, formAction, pending] = useActionState(forgotPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [email, setEmail] = useState("");
  const [remaining, setRemaining] = useState(0);
  const [seenSuccess, setSeenSuccess] = useState<AuthFormState | null>(null);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.forgot");
  const messages = useCodedMessages();
  const loginHref = portal === "admin" ? adminRoutes.login : authRoutes.login;
  const confirmed = Boolean(state.success);

  if (state.success && state !== seenSuccess) {
    setSeenSuccess(state);
    setRemaining(RESEND_COOLDOWN_SECONDS);
  }

  useEffect(() => {
    if (remaining <= 0) {
      return;
    }

    const timer = window.setTimeout(() => {
      setRemaining((value) => Math.max(0, value - 1));
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [remaining]);

  return (
    <form
      className={styles.form}
      action={formAction}
      noValidate
      onSubmit={(event) => {
        if (pending || remaining > 0) {
          event.preventDefault();
          return;
        }

        const parsed = forgotPasswordSchema.safeParse({
          email: new FormData(event.currentTarget).get("email"),
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("forgotEmail");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {portal === "admin" ? <input type="hidden" name="from" value="admin" /> : null}
      <div className={cn(styles.card, portal === "admin" && styles.adminCard)}>
        <div className={styles.cardHeader}>
          <span className={cn(styles.cardIcon, portal === "admin" && styles.adminIcon)}>
            <KeyRound aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{confirmed ? t("sentTitle") : t("cardTitle")}</p>
            <p className={styles.cardLede}>{confirmed ? t("sentLede") : t("cardLede")}</p>
          </div>
        </div>
        {notice ? <Alert variant="info">{notice}</Alert> : null}
        {state.success ? <Alert variant="success">{messages.error(state.success)}</Alert> : null}
        {clientError || state.error ? (
          <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
        ) : null}
        {confirmed ? null : (
          <div className={styles.fields}>
            <Field id="email" label={t("email")} required error={messages.field(fieldErrors, "email")}>
              <div className={styles.control}>
                <Mail aria-hidden="true" size={16} className={styles.leadIcon} />
                <Input
                  id="email"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  required
                  value={email}
                  disabled={pending}
                  invalid={Boolean(messages.field(fieldErrors, "email"))}
                  className={cn(styles.input, styles.inputWithIcon)}
                  onChange={(event) => setEmail(event.currentTarget.value)}
                />
              </div>
            </Field>
          </div>
        )}
        {confirmed ? <input type="hidden" name="email" value={email} /> : null}
        <button
          type="submit"
          className={cn(styles.submit, confirmed && styles.submitSecondary)}
          disabled={pending || (confirmed && remaining > 0)}
          aria-busy={pending}
        >
          {pending ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              {t("pending")}
            </>
          ) : confirmed ? (
            remaining > 0 ? t("resendWait", { seconds: remaining }) : t("resend")
          ) : (
            <>
              {t("submit")}
              <ArrowRight aria-hidden="true" size={18} className={styles.submitArrow} />
            </>
          )}
        </button>
        {confirmed && remaining > 0 ? <p className={styles.resendNote}>{t("resendHint")}</p> : null}
      </div>
      <p className={styles.footer}>
        {t("remembered")}{" "}
        <Link href={loginHref} className={styles.inlineLink}>
          {t("login")}
        </Link>
      </p>
    </form>
  );
}
