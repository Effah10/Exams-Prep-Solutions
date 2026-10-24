"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { ArrowRight, Lock } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { PasswordUpdatedNotice } from "@/components/auth/password-updated-notice";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PasswordMatch, PasswordRequirements } from "@/components/forms/password-requirements";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { resetPasswordAction } from "@/lib/auth/actions";
import type { RecoveryPortal } from "@/lib/auth/recovery";
import { recoveryForgotPath, recoveryLoginPath } from "@/lib/auth/recovery";
import { resetPasswordSchema, type AuthFormState } from "@/lib/validators/auth";
import { cn } from "@/utils/cn";
import styles from "@/components/forms/login-form.module.css";

const initialState: AuthFormState = {};

type ResetPasswordFormProps = {
  portal?: RecoveryPortal;
};

export function ResetPasswordForm({ portal = "student" }: ResetPasswordFormProps) {
  const [state, formAction, pending] = useActionState(resetPasswordAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [confirmVisible, setConfirmVisible] = useState(false);
  const submitLock = useRef(false);
  const fieldErrors = clientErrors ?? state.fieldErrors;
  const t = useTranslations("auth.reset");
  const messages = useCodedMessages();
  const loginHref = state.loginPath ?? recoveryLoginPath(portal);
  const shownError = clientError ?? state.error;
  const needsNewLink = shownError === "resetInvalid" || shownError === "expired" || shownError === "invalid" || shownError === "auth";

  useEffect(() => {
    if (!pending && state.error) submitLock.current = false;
  }, [pending, state.error]);

  if (state.success) {
    return <PasswordUpdatedNotice loginPath={loginHref} portal={portal} />;
  }

  return (
    <form
      className={styles.form}
      action={formAction}
      noValidate
      onSubmit={(event) => {
        if (pending || submitLock.current) {
          event.preventDefault();
          return;
        }

        const formData = new FormData(event.currentTarget);
        const parsed = resetPasswordSchema.safeParse({
          password: formData.get("password"),
          confirmPassword: formData.get("confirmPassword"),
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("formInvalid");
        } else {
          submitLock.current = true;
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      <div className={cn(styles.card, portal === "admin" && styles.adminCard)}>
        <div className={styles.cardHeader}>
          <span className={cn(styles.cardIcon, portal === "admin" && styles.adminIcon)}>
            <Lock aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{t("cardTitle")}</p>
            <p className={styles.cardLede}>{t("cardLede")}</p>
          </div>
        </div>
        {shownError ? <Alert variant="error">{messages.error(shownError)}</Alert> : null}
        {needsNewLink ? (
          <p className={styles.help}>
            <Link href={recoveryForgotPath(portal)} className={styles.inlineLink}>{t("requestNew")}</Link>
            {" · "}
            <Link href={loginHref} className={styles.inlineLink}>{t("returnLogin")}</Link>
          </p>
        ) : null}
        <div className={styles.fields}>
          <Field
            id="password"
            label={t("password")}
            error={messages.field(fieldErrors, "password")}
          >
            <div className={styles.control}>
              <Lock aria-hidden="true" size={16} className={styles.leadIcon} />
              <Input
                id="password"
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                required
                value={password}
                disabled={pending}
                invalid={Boolean(messages.field(fieldErrors, "password"))}
                className={cn(styles.input, styles.inputWithIcon, styles.passwordInput)}
                onChange={(event) => setPassword(event.currentTarget.value)}
              />
              <button
                type="button"
                className={styles.reveal}
                disabled={pending}
                aria-pressed={passwordVisible}
                aria-controls="password"
                onClick={() => setPasswordVisible((value) => !value)}
              >
                {passwordVisible ? t("hidePassword") : t("showPassword")}
              </button>
            </div>
            <PasswordRequirements password={password} />
          </Field>
          <Field
            id="confirmPassword"
            label={t("confirmPassword")}
            error={messages.field(fieldErrors, "confirmPassword")}
          >
            <div className={styles.control}>
              <Lock aria-hidden="true" size={16} className={styles.leadIcon} />
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type={confirmVisible ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                required
                value={confirmPassword}
                disabled={pending}
                invalid={Boolean(messages.field(fieldErrors, "confirmPassword"))}
                className={cn(styles.input, styles.inputWithIcon, styles.passwordInput)}
                onChange={(event) => setConfirmPassword(event.currentTarget.value)}
              />
              <button
                type="button"
                className={styles.reveal}
                disabled={pending}
                aria-pressed={confirmVisible}
                aria-controls="confirmPassword"
                onClick={() => setConfirmVisible((value) => !value)}
              >
                {confirmVisible ? t("hidePassword") : t("showPassword")}
              </button>
            </div>
            <PasswordMatch password={password} confirmPassword={confirmPassword} />
          </Field>
        </div>
        <button type="submit" className={styles.submit} disabled={pending} aria-busy={pending}>
          {pending ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              {t("pending")}
            </>
          ) : (
            <>
              {t("submit")}
              <ArrowRight aria-hidden="true" size={18} className={styles.submitArrow} />
            </>
          )}
        </button>
      </div>
    </form>
  );
}
