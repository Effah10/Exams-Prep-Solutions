"use client";

import { ArrowRight, Lock, Shield } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useActionState, useEffect, useState } from "react";

import { PasswordMatch, PasswordRequirements } from "@/components/forms/password-requirements";
import { Alert } from "@/components/ui/alert";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  acceptInvitationAction,
  previewInvitationAction,
  type AcceptInviteState,
  type InvitationPreview,
} from "@/lib/admin/invite-actions";
import { logoutCurrentBrowserAction } from "@/lib/auth/actions";
import { adminRoutes } from "@/lib/constants/routes";
import { cn } from "@/utils/cn";
import styles from "@/components/forms/login-form.module.css";

const initialState: AcceptInviteState = { status: "idle" };

function readFragmentToken() {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return params.get("token") ?? "";
}

export function AdminInviteAccept({ signedInAs }: { signedInAs: string | null }) {
  const t = useTranslations("admin.invite");
  const tLevels = useTranslations("admin.levels");
  const tErrors = useTranslations("admin.team.errors");
  const format = useFormatter();
  const [token, setToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [state, formAction, pending] = useActionState(acceptInvitationAction, initialState);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  useEffect(() => {
    const value = readFragmentToken();
    // Remove the secret from the address bar and history as soon as it is read.
    window.history.replaceState(null, "", window.location.pathname);
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setToken(value);
    });
    if (value) {
      previewInvitationAction(value).then((result) => {
        if (!cancelled) setPreview(result);
      });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const card = (children: React.ReactNode) => (
    <div className={styles.form}>
      <div className={cn(styles.card, styles.adminCard)}>
        <div className={styles.cardHeader}>
          <span className={cn(styles.cardIcon, styles.adminIcon)}>
            <Shield aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{t("cardTitle")}</p>
            <p className={styles.cardLede}>{t("cardLede")}</p>
          </div>
        </div>
        {children}
      </div>
    </div>
  );

  if (signedInAs) {
    return card(
      <>
        <Alert variant="info">{t("signedIn", { name: signedInAs })}</Alert>
        <form action={logoutCurrentBrowserAction}>
          <input type="hidden" name="returnPath" value={adminRoutes.login} />
          <button type="submit" className={styles.submit}>
            {t("signOut")}
          </button>
        </form>
      </>,
    );
  }

  if (token === null || (token && preview === null)) {
    return card(<p className={styles.cardLede}>{t("checking")}</p>);
  }

  if (!token || !preview || preview.state !== "pending") {
    const reason: Exclude<InvitationPreview["state"], "pending"> =
      !token || !preview || preview.state === "pending" ? "invalid" : preview.state;
    return card(
      <>
        <Alert variant="error">{t(`states.${reason}`)}</Alert>
        <Link href={adminRoutes.login} className={styles.inlineLink}>
          {t("goToLogin")}
        </Link>
      </>,
    );
  }

  const errorText =
    state.status === "error"
      ? state.error === "passwordMin" ||
        state.error === "passwordMax" ||
        state.error === "passwordMismatch" ||
        state.error === "confirmPassword"
        ? t(`password.${state.error}`)
        : tErrors(state.error)
      : null;

  return (
    <form className={styles.form} action={formAction} noValidate>
      <input type="hidden" name="token" value={token} />
      <div className={cn(styles.card, styles.adminCard)}>
        <div className={styles.cardHeader}>
          <span className={cn(styles.cardIcon, styles.adminIcon)}>
            <Shield aria-hidden="true" size={18} />
          </span>
          <div>
            <p className={styles.cardTitle}>{t("welcome", { name: preview.fullName })}</p>
            <p className={styles.cardLede}>
              {t("summary", {
                level: tLevels(preview.level),
                team: preview.teamName ?? tLevels("tabtech"),
                email: preview.email,
              })}
            </p>
          </div>
        </div>
        {errorText ? <Alert variant="error">{errorText}</Alert> : null}
        {state.status === "signin" ? (
          <Alert variant="success">
            {t("accepted")}{" "}
            <Link href={adminRoutes.login} className={styles.inlineLink}>
              {t("goToLogin")}
            </Link>
          </Alert>
        ) : null}
        <div className={styles.fields}>
          <Field id="invite-password" label={t("password.label")} hint={t("password.hint")}>
            <div className={styles.control}>
              <Lock aria-hidden="true" size={16} className={styles.leadIcon} />
              <Input
                id="invite-password"
                name="password"
                type={passwordVisible ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                required
                value={password}
                disabled={pending}
                onChange={(event) => setPassword(event.currentTarget.value)}
                className={cn(styles.input, styles.inputWithIcon, styles.passwordInput)}
              />
              <button
                type="button"
                className={styles.reveal}
                aria-pressed={passwordVisible}
                aria-controls="invite-password"
                onClick={() => setPasswordVisible((value) => !value)}
              >
                {passwordVisible ? t("password.hide") : t("password.show")}
              </button>
            </div>
            <PasswordRequirements password={password} />
          </Field>
          <Field id="invite-confirm" label={t("password.confirm")}>
            <div className={styles.control}>
              <Lock aria-hidden="true" size={16} className={styles.leadIcon} />
              <Input
                id="invite-confirm"
                name="confirmPassword"
                type={passwordVisible ? "text" : "password"}
                autoComplete="new-password"
                spellCheck={false}
                required
                value={confirmPassword}
                disabled={pending}
                onChange={(event) => setConfirmPassword(event.currentTarget.value)}
                className={cn(styles.input, styles.inputWithIcon)}
              />
            </div>
            <PasswordMatch password={password} confirmPassword={confirmPassword} />
          </Field>
        </div>
        <p className={styles.cardLede}>
          {t("expires", { date: format.dateTime(new Date(preview.expiresAt), { dateStyle: "medium", timeStyle: "short" }) })}
        </p>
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
