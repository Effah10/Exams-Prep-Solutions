"use client";

import { useRef, useState } from "react";
import { useActionState } from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";

import { replaceUnlinkedTutorOriginalAction, stageTutorOriginalAction } from "@/lib/admin/tutor-desk-actions";
import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { cn } from "@/utils/cn";

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function TutorStageForm() {
  const t = useTranslations("admin.tutorSources");
  const [state, action, pending] = useActionState(stageTutorOriginalAction, null);
  const inputRef = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const [file, setFile] = useState<File | null>(null);

  return (
    <form
      action={action}
      className={cn(styles.card, styles.page)}
      onSubmit={(event) => {
        if (pending || submitted.current) {
          event.preventDefault();
          return;
        }
        submitted.current = true;
      }}
    >
      <h1 className={styles.title}>{t("add")}</h1>
      <p className={styles.note}>{t("formats")}</p>
      <div className={styles.drop}>
        <input
          ref={inputRef}
          id="tutor-file"
          name="file"
          className={styles.fileInput}
          type="file"
          accept=".txt,.md,text/plain,text/markdown"
          required
          aria-label={t("chooseFile")}
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
        {file ? (
          <div className={styles.file}>
            <span className={styles.icon} data-kind="staged"><FileText aria-hidden="true" size={16} /></span>
            <div className={styles.fileMeta}>
              <strong>{file.name}</strong>
              <span>{formatSize(file.size)}</span>
            </div>
            <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>{t("replaceFile")}</Button>
          </div>
        ) : (
          <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>{t("chooseFile")}</Button>
        )}
      </div>
      {state?.status === "error" ? <p className={cn(team.status, team.statusError)} role="alert">{t("errors.invalid")}</p> : null}
      <Button type="submit" variant="brand" pending={pending} pendingLabel={t("uploading")}>{t("stage")}</Button>
    </form>
  );
}

export function TutorReplaceFile({ originalId, filename, byteSize }: { originalId: string; filename: string; byteSize: number }) {
  const t = useTranslations("admin.tutorSources");
  const inputRef = useRef<HTMLInputElement>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function replace(file: File | undefined) {
    if (!file || pending) return;
    setPending(true);
    setMessage(null);
    const body = new FormData();
    body.set("file", file);
    const result = await replaceUnlinkedTutorOriginalAction(originalId, body);
    if (result?.status === "error") {
      setPending(false);
      setMessage(t(result.code === "protected" || result.code === "unavailable" || result.code === "forbidden" ? `errors.${result.code}` : "errors.invalid"));
    }
  }

  return (
    <div className={styles.file}>
      <span className={styles.icon} data-kind="staged"><FileText aria-hidden="true" size={16} /></span>
      <div className={styles.fileMeta}>
        <strong>{filename}</strong>
        <span>{pending ? t("uploading") : t("fileReady", { count: byteSize })}</span>
      </div>
      <input
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept=".txt,.md,text/plain,text/markdown"
        aria-label={t("replaceFile")}
        onChange={(event) => void replace(event.target.files?.[0])}
      />
      <Button type="button" variant="secondary" pending={pending} pendingLabel={t("replacing")} onClick={() => inputRef.current?.click()}>{t("replaceFile")}</Button>
      {message ? <p className={cn(team.status, team.statusError)} role="alert">{message}</p> : null}
    </div>
  );
}
