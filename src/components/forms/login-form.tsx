"use client";

import { useActionState, useState } from "react";
import { ArrowRight, Lock, Mail, User } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";

import { isWrongPortalError, WrongPortalAlert } from "@/components/auth/wrong-portal-alert";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCodedMessages } from "@/i18n/use-coded-messages";
import { loginAction } from "@/lib/auth/actions";
import { adminRoutes, authRoutes, publicRoutes } from "@/lib/constants/routes";
import { loginSchema, type AuthFormState } from "@/lib/validators/auth";
import { cn } from "@/utils/cn";
import styles from "@/components/forms/login-form.module.css";

const initialState: AuthFormState = {};

type LoginFormProps = {
  nextPath?: string;
  notice?: string;
  noticeVariant?: "error" | "success" | "info";
};

export function LoginForm({ nextPath, notice, noticeVariant = "info" }: LoginFormProps) {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const [clientError, setClientError] = useState<string>();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [passwordVisible, setPasswordVisible] = useState(false);
  const t = useTranslations("auth.login");
  const messages = useCodedMessages();
  const fieldErrors = clientErrors ?? state.fieldErrors;

  return (
    <form
      className={styles.form}
      action={formAction}
      noValidate
      onSubmit={(event) => {
        if (pending) {
          event.preventDefault();
          return;
        }

        const formData = new FormData(event.currentTarget);
        const parsed = loginSchema.safeParse({
          email: formData.get("email"),
          password: formData.get("password"),
          next: formData.get("next") || undefined,
        });

        if (!parsed.success) {
          event.preventDefault();
          setClientErrors(parsed.error.flatten().fieldErrors);
          setClientError("loginInvalid");
        } else {
          setClientErrors(undefined);
          setClientError(undefined);
        }
      }}
    >
      {nextPath ? <input type="hidden" name="next" value={nextPath} /> : null}
      <div className={styles.card}>
        <div className={styles.cardHeader}>
          <span className={styles.cardIcon}>
            <User aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{t("cardTitle")}</p>
            <p className={styles.cardLede}>{t("cardLede")}</p>
          </div>
        </div>
        {notice ? <Alert variant={noticeVariant}>{notice}</Alert> : null}
        {isWrongPortalError(state.error) ? (
          <WrongPortalAlert
            message={t("wrongPortal")}
            href={adminRoutes.login}
            linkLabel={t("wrongPortalLink")}
          />
        ) : clientError || state.error ? (
          <Alert variant="error">{messages.error(clientError ?? state.error)}</Alert>
        ) : null}
        <div className={styles.fields}>
          <Field id="email" label={t("email")} error={messages.field(fieldErrors, "email")}>
          <div className={styles.control}>
            <Mail aria-hidden="true" size={16} className={styles.leadIcon} />
            <Input
              id="email"
              name="email"
              type="email"
              inputMode="email"
              autoComplete="username"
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
        <div className={styles.passwordGroup}>
          <Field id="password" label={t("password")} error={messages.field(fieldErrors, "password")}>
            <div className={styles.control}>
              <Lock aria-hidden="true" size={16} className={styles.leadIcon} />
              <Input
                id="password"
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete="current-password"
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
          </Field>
          <Link href={authRoutes.forgotPassword} className={styles.forgot}>
            {t("forgot")}
          </Link>
        </div>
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
      <p className={styles.footer}>
        {t("newStudent")}{" "}
        <Link href={authRoutes.register} className={styles.inlineLink}>
          {t("createAccount")}
        </Link>
      </p>
      <p className={styles.help}>
        {t("needHelp")}{" "}
        <Link href={publicRoutes.contact} className={styles.inlineLink}>
          {t("contact")}
        </Link>
      </p>
    </form>
  );
}
