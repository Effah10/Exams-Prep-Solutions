"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";

import { passwordRequirementStatus } from "@/lib/auth/password-rules";
import { cn } from "@/utils/cn";

import styles from "./password-requirements.module.css";

type PasswordRequirementsProps = {
  password: string;
};

type PasswordMatchProps = {
  password: string;
  confirmPassword: string;
};

export function PasswordRequirements({ password }: PasswordRequirementsProps) {
  const t = useTranslations("auth.passwordRules");
  const status = passwordRequirementStatus(password, "");
  const items = [
    { id: "minLength", met: status.minLength, label: t("minLength") },
    { id: "uppercase", met: status.uppercase, label: t("uppercase") },
    { id: "lowercase", met: status.lowercase, label: t("lowercase") },
    { id: "digit", met: status.digit, label: t("digit") },
    { id: "symbol", met: status.symbol, label: t("symbol") },
  ] as const;

  return (
    <div className={styles.rules}>
      <p className={styles.legend} id="password-requirements-label">
        {t("legend")}
      </p>
      <ul className={styles.list} aria-labelledby="password-requirements-label">
        {items.map((item) => (
          <li key={item.id} className={cn(styles.item, item.met && styles.itemMet)}>
            <span className={styles.mark} aria-hidden="true">
              {item.met ? <Check size={14} strokeWidth={2.75} /> : null}
            </span>
            <span>{item.label}</span>
            <span className={styles.hidden}>{item.met ? t("met") : t("unmet")}</span>
          </li>
        ))}
        {password.length > 0 && !status.withinAuthBytes ? (
          <li className={styles.item}>
            <span className={styles.mark} aria-hidden="true" />
            <span>{t("tooLong")}</span>
            <span className={styles.hidden}>{t("unmet")}</span>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export function PasswordMatch({ password, confirmPassword }: PasswordMatchProps) {
  const t = useTranslations("auth.passwordRules");
  const met = passwordRequirementStatus(password, confirmPassword).matches;

  return (
    <p className={cn(styles.match, met && styles.itemMet)}>
      <span className={styles.mark} aria-hidden="true">
        {met ? <Check size={14} strokeWidth={2.75} /> : null}
      </span>
      <span>{t("matches")}</span>
      <span className={styles.hidden}>{met ? t("met") : t("unmet")}</span>
    </p>
  );
}
