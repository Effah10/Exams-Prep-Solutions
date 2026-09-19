"use client";

import { useFormStatus } from "react-dom";
import { ArrowRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { completeEmailLinkAction } from "@/lib/auth/complete-email-link";
import styles from "@/components/forms/login-form.module.css";

function ContinueButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  const t = useTranslations("common");

  return (
    <button type="submit" className={styles.submit} disabled={pending} aria-busy={pending}>
      {pending ? (
        <>
          <span className={styles.spinner} aria-hidden="true" />
          {t("pleaseWait")}
        </>
      ) : (
        <>
          {label}
          <ArrowRight aria-hidden="true" size={18} className={styles.submitArrow} />
        </>
      )}
    </button>
  );
}

type ConfirmEmailLinkFormProps = {
  code?: string;
  tokenHash?: string;
  type?: string;
  next?: string;
  from?: string;
  label: string;
};

export function ConfirmEmailLinkForm({
  code,
  tokenHash,
  type,
  next,
  from,
  label,
}: ConfirmEmailLinkFormProps) {
  return (
    <form action={completeEmailLinkAction} className={styles.form}>
      {code ? <input type="hidden" name="code" value={code} /> : null}
      {tokenHash ? <input type="hidden" name="token_hash" value={tokenHash} /> : null}
      {type ? <input type="hidden" name="type" value={type} /> : null}
      {next ? <input type="hidden" name="next" value={next} /> : null}
      {from ? <input type="hidden" name="from" value={from} /> : null}
      <ContinueButton label={label} />
    </form>
  );
}
