"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { useActionState } from "react";
import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";

import { abortTutorCurriculumUploadAction, beginTutorCurriculumUploadAction, completeTutorCurriculumUploadAction, replaceUnlinkedTutorOriginalAction, stageTutorOriginalAction } from "@/lib/admin/tutor-desk-actions";
import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import { TUTOR_CURRICULUM_BUCKET, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_ORIGINAL_BYTES } from "@/lib/tutor/knowledge/limits.ts";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/utils/cn";

function fileErrorKey(code: string) {
  const known = ["invalid", "forbidden", "unavailable", "protected", "encrypted", "scanned", "malformed", "too_large", "too_many_pages", "too_long", "timeout", "unsupported", "configuration", "duplicate", "range", "curriculum_too_large", "curriculum_too_many_pages", "busy"];
  return (known.includes(code) ? `errors.${code}` : "errors.invalid") as "errors.invalid";
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function TutorStageForm() {
  const t = useTranslations("admin.tutorSources");
  const router = useRouter();
  const [state, action, pending] = useActionState(stageTutorOriginalAction, null);
  const inputRef = useRef<HTMLInputElement>(null);
  const submitted = useRef(false);
  const [file, setFile] = useState<File | null>(null);
  const [curriculumError, setCurriculumError] = useState<string | null>(null);
  const [curriculumPending, setCurriculumPending] = useState(false);
  const uploadedFile = useRef<{ name: string; fileId: string } | null>(null);
  useEffect(() => {
    if (state?.status === "error") submitted.current = false;
  }, [state]);

  async function uploadCurriculum(selected: File) {
    setCurriculumError(null);
    if (selected.size > TUTOR_MAX_CURRICULUM_BYTES) {
      submitted.current = false;
      setCurriculumError("curriculum_too_large");
      return;
    }
    setCurriculumPending(true);
    if (uploadedFile.current?.name === selected.name) {
      const completed = await completeTutorCurriculumUploadAction(uploadedFile.current.fileId);
      if (completed?.status === "ok") {
        router.push(`${adminRoutes.tutorSources}/curriculum/${completed.fileId}`);
        return;
      }
      if (completed?.code === "busy") {
        submitted.current = false;
        setCurriculumPending(false);
        setCurriculumError("busy");
        return;
      }
      uploadedFile.current = null;
    }
    const begun = await beginTutorCurriculumUploadAction(selected.name, selected.size);
    if (begun.status !== "ok") {
      submitted.current = false;
      setCurriculumPending(false);
      setCurriculumError(begun.code);
      return;
    }
    const uploaded = await createSupabaseBrowserClient().storage.from(TUTOR_CURRICULUM_BUCKET).uploadToSignedUrl(begun.storagePath, begun.token, selected, {
      contentType: "application/pdf",
      upsert: false,
    });
    if (uploaded.error) {
      const aborted = await abortTutorCurriculumUploadAction(begun.fileId);
      submitted.current = false;
      setCurriculumPending(false);
      setCurriculumError(aborted.status === "error" ? aborted.code : "generic");
      return;
    }
    uploadedFile.current = { name: selected.name, fileId: begun.fileId };
    const completed = await completeTutorCurriculumUploadAction(begun.fileId);
    if (completed?.status !== "ok") {
      submitted.current = false;
      setCurriculumPending(false);
      setCurriculumError(completed?.code ?? "generic");
      return;
    }
    uploadedFile.current = null;
    router.push(`${adminRoutes.tutorSources}/curriculum/${completed.fileId}`);
  }

  return (
    <form
      action={action}
      className={cn(styles.card, styles.page)}
      onSubmit={(event) => {
        if (pending || curriculumPending || submitted.current) {
          event.preventDefault();
          return;
        }
        submitted.current = true;
        if (file && file.size > TUTOR_MAX_ORIGINAL_BYTES && /\.pdf$/i.test(file.name)) {
          event.preventDefault();
          void uploadCurriculum(file);
        }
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
          accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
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
      {pending || curriculumPending ? <p className={styles.note} role="status">{t("extracting")}</p> : null}
      {state?.status === "error" ? <p className={cn(team.status, team.statusError)} role="alert">{t(fileErrorKey(state.code))}</p> : null}
      {curriculumError ? <p className={cn(team.status, team.statusError)} role="alert">{t(fileErrorKey(curriculumError))}</p> : null}
      <Button type="submit" variant="brand" pending={pending || curriculumPending} pendingLabel={t("extracting")}>{t("stage")}</Button>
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
      setMessage(t(fileErrorKey(result.code)));
    }
  }

  return (
    <div className={styles.file}>
      <span className={styles.icon} data-kind="staged"><FileText aria-hidden="true" size={16} /></span>
      <div className={styles.fileMeta}>
        <strong>{filename}</strong>
        <span>{pending ? t("extracting") : t("fileReady", { count: byteSize })}</span>
      </div>
      <input
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept=".txt,.md,.pdf,text/plain,text/markdown,application/pdf"
        aria-label={t("replaceFile")}
        onChange={(event) => void replace(event.target.files?.[0])}
      />
      <Button type="button" variant="secondary" pending={pending} pendingLabel={t("replacing")} onClick={() => inputRef.current?.click()}>{t("replaceFile")}</Button>
      {message ? <p className={cn(team.status, team.statusError)} role="alert">{message}</p> : null}
    </div>
  );
}
