"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { resendConfirmationAction } from "@/lib/auth/actions";
import { authRoutes } from "@/lib/constants/routes";
import { forgotPasswordSchema, type AuthFormState } from "@/lib/validators/auth";
import { cn } from "@/utils/cn";
import styles from "@/components/forms/login-form.module.css";

const initialState: AuthFormState = {};
const RESEND_COOLDOWN_SECONDS = 60;

export function ResendConfirmationForm({ initialEmail = "" }: { initialEmail?: string }) {
  const [state, formAction, pending] = useActionState(resendConfirmationAction, initialState);
  const [email, setEmail] = useState(initialEmail);
  const [clientError, setClientError] = useState<string>();
  const [remaining, setRemaining] = useState(0);
  const [seenSuccess, setSeenSuccess] = useState<AuthFormState | null>(null);
  const t = useTranslations("auth.checkEmail");
  const messages = useCodedMessages();

  if (state.success && state !== seenSuccess) {
    setSeenSuccess(state);
    setRemaining(RESEND_COOLDOWN_SECONDS);
  }

  useEffect(() => {
    if (remaining <= 0) {
      return;
    }

    const timer = window.setTimeout(() => setRemaining((value) => Math.max(0, value - 1)), 1000);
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
          setClientError("forgotEmail");
          return;
        }

        setClientError(undefined);
      }}
    >
      <div className={styles.card}>
        <Alert variant="info">{t("info")}</Alert>
        <ul className={styles.noteList}>
          <li>{t("inbox")}</li>
          <li>{t("expires")}</li>
          <li>{t("existing")}</li>
        </ul>
        {state.success ? <Alert variant="success">{messages.error(state.success)}</Alert> : null}
        {clientError || state.error ? (
          <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
        ) : null}
        <div className={styles.fields}>
          <Field id="email" label={t("email")} required>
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
              className={styles.input}
              onChange={(event) => setEmail(event.currentTarget.value)}
            />
          </Field>
        </div>
        <button
          type="submit"
          className={cn(styles.submit, styles.submitSecondary)}
          disabled={pending || remaining > 0}
          aria-busy={pending}
        >
          {pending ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              {t("pending")}
            </>
          ) : remaining > 0 ? (
            t("resendWait", { seconds: remaining })
          ) : (
            t("resend")
          )}
        </button>
        {remaining > 0 ? <p className={styles.resendNote}>{t("resendHint")}</p> : null}
      </div>
      <p className={styles.footer}>
        <Link href={authRoutes.login} className={styles.inlineLink}>
          {t("signIn")}
        </Link>
        {" · "}
        <Link href={authRoutes.forgotPassword} className={styles.inlineLink}>
          {t("forgot")}
        </Link>
      </p>
    </form>
  );
}
