"use client";

import { Upload } from "lucide-react";
import { useTranslations } from "next-intl";
import { useActionState } from "react";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import type { ImportUploadState } from "@/lib/import/import-batch-actions";

export function ImportUploadForm({
  action,
  examPaperId,
}: {
  action: (state: ImportUploadState, formData: FormData) => Promise<ImportUploadState>;
  examPaperId?: string;
}) {
  const t = useTranslations("admin.import");
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={styles.uploadBox}>
      {examPaperId ? <input type="hidden" name="examPaperId" value={examPaperId} /> : null}
      <h2 className={styles.sectionHeading}>{t("uploadHeading")}</h2>
      <p className={styles.hint}>{t("formatHint")}</p>
      <label>
        <span className={common.label}>{t("fileLabel")}</span>
        <input type="file" name="file" accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required className={common.input} />
      </label>
      {state.error ? <p className={styles.error} role="alert">{t(`errors.${state.error}` as "errors.permission")}</p> : null}
      {state.resume ? <p className={styles.hint} data-testid="import-resume-notice" role="status">{t("resumeNotice")}</p> : null}
      <button type="submit" className={common.button} disabled={pending} aria-busy={pending || undefined}>
        <Upload aria-hidden="true" size={16} /> {pending ? t("uploading") : t("uploadAction")}
      </button>
    </form>
  );
}
