"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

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
          <button type="button" className={styles.primary} disabled={pending} aria-busy={pending} onClick={() => startTransition(() => router.refresh())}>
            {pending ? t("retrying") : t("retry")}
          </button>
          <Link href={backHref} className={styles.secondary}>
            {t("backToSubjects")}
          </Link>
        </div>
      </section>
    </div>
  );
}
