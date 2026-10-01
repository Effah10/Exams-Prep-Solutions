"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

import { Button } from "@/components/ui/button";
import styles from "@/components/student/practice/practice.module.css";

/** Loading failure on a practice page: explain, offer a retry (re-runs the server load) and a way out. */
export function PracticeErrorState({ code, backHref }: { code: string; backHref: string }) {
  const t = useTranslations("student.practice");
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <div className={styles.page}>
      <section className={`${styles.panel} ${styles.errorPanel}`} role="alert">
        <h1 className={styles.title}>{t("errorTitle")}</h1>
        <p className={styles.hint}>{t(`errors.${code}` as "errors.session_failed")}</p>
        <div className={styles.actions}>
          <Button type="button" disabled={pending} pending={pending} pendingLabel={t("retrying")} onClick={() => startTransition(() => router.refresh())}>
            {pending ? t("retrying") : t("retry")}
          </Button>
          <Button href={backHref} variant="secondary">
            {t("backToSubjects")}
          </Button>
        </div>
      </section>
    </div>
  );
}
