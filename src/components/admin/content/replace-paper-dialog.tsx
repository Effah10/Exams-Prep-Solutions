"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useId, useState, useTransition } from "react";

import { AdminDialog } from "@/components/admin/content/exam-paper-ui";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/content/exam-paper.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import { paperUsageAction, replacePaperAction, type PaperUsage } from "@/lib/import/reconcile-actions";
import { cn } from "@/utils/cn";

/** Keeps the old paper with its attempts and results, and opens a new draft for corrected content. */
export function ReplacePaperDialog({ open, onClose, paperId }: { open: boolean; onClose: () => void; paperId: string }) {
  const t = useTranslations("admin.replacePaper");
  const router = useRouter();
  const [usage, setUsage] = useState<PaperUsage | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const reasonId = useId();

  useEffect(() => {
    if (!open) return;
    start(async () => {
      const result = await paperUsageAction(paperId).catch(() => ({ ok: false as const, error: "saveFailed" as const }));
      if (result.ok) setUsage(result.usage);
      else setError(t("loadFailed"));
    });
  }, [open, paperId, t]);

  const blocked = usage ? (usage.openAttempts > 0 ? t("openAttempts", { count: usage.openAttempts }) : usage.fullExamTaken ? t("fullExamTaken") : null) : null;
  const close = () => {
    if (pending) return;
    setError(null);
    onClose();
  };

  return (
    <AdminDialog open={open} title={t("title")} description={t("lede")} onClose={close}>
      <form className={styles.dialogStack} data-testid="replace-paper-dialog" onSubmit={(event) => {
        event.preventDefault();
        setError(null);
        start(async () => {
          const result = await replacePaperAction(paperId, reason).catch(() => ({ ok: false as const, error: "saveFailed" as const }));
          if (!result.ok) {
            setError(result.error === "inProgress" ? t("errors.inProgress") : result.error === "fullExamTaken" ? t("fullExamTaken") : result.error === "permission" ? t("errors.permission") : t("errors.saveFailed"));
            return;
          }
          onClose();
          router.push(`${adminRoutes.examPapers}/${result.paperId}`);
        });
      }}>
        {usage ? (
          <dl className={styles.removalFacts}>
            <div><dt>{t("attemptsKept")}</dt><dd>{usage.attempts}</dd></div>
            <div><dt>{t("questionsKept")}</dt><dd>{usage.questions}</dd></div>
            <div><dt>{t("importsKept")}</dt><dd>{usage.imports}</dd></div>
          </dl>
        ) : null}
        <p className={styles.hint}>{t(usage?.fullExam ? "bodyFullExam" : "body")}</p>
        {blocked ? <p className={cn(common.banner, common.bannerError)} role="alert">{blocked}</p> : (
          <div>
            <label htmlFor={reasonId} className={common.label}>{t("reason")}</label>
            <input id={reasonId} className={common.input} value={reason} minLength={3} maxLength={500} required onChange={(event) => setReason(event.target.value)} />
          </div>
        )}
        {error ? <p className={cn(common.banner, common.bannerError)} role="alert">{error}</p> : null}
        <div className={cn(styles.dialogFoot, styles.stickyFoot)}>
          <button type="button" className={cn(styles.btn, styles.btnSecondary)} disabled={pending} onClick={close}>{t("cancel")}</button>
          <button type="submit" className={cn(styles.btn, styles.btnPrimary)} disabled={pending || !usage || Boolean(blocked) || reason.trim().length < 3}>{pending ? t("working") : t("confirm")}</button>
        </div>
      </form>
    </AdminDialog>
  );
}
