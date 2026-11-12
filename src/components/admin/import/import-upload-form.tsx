"use client";

import { Upload, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, useTransition } from "react";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import type { ImportUploadState } from "@/lib/import/import-batch-actions";
import {
  abortImportPdfSignedUploadAction,
  beginImportPdfSignedUploadAction,
  finalizeImportPdfSignedUploadAction,
  uploadImportDocxAction,
} from "@/lib/import/import-batch-actions";
import {
  createImportQueueItem,
  detectImportFileKind,
  importFileWithinLimit,
  takeImportQueueBatch,
  type ImportDocumentRole,
  type ImportQueueItem,
} from "@/lib/import/import-queue";
import { adminRoutes } from "@/lib/constants/routes";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

function newLocalId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function ImportUploadForm({
  action = uploadImportDocxAction,
  examPaperId,
}: {
  action?: (state: ImportUploadState, formData: FormData) => Promise<ImportUploadState>;
  examPaperId?: string;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const filesRef = useRef<Map<string, File>>(new Map());
  const [items, setItems] = useState<ImportQueueItem[]>([]);
  const [defaultRole, setDefaultRole] = useState<ImportDocumentRole>("combined");
  const [matchBatchId, setMatchBatchId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const updateItem = (localId: string, patch: Partial<ImportQueueItem>) => {
    setItems((current) => current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  };

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setError(null);
    const next: ImportQueueItem[] = [];
    for (const file of Array.from(list)) {
      const kind = detectImportFileKind(file.name, file.type);
      const localId = newLocalId();
      if (kind === "unsupported") {
        next.push({
          ...createImportQueueItem({
            localId,
            filename: file.name,
            byteSize: file.size,
            mimeType: file.type,
            role: defaultRole,
          }),
          status: "failed",
          errorCode: "unsupportedFormat",
        });
        continue;
      }
      if (!importFileWithinLimit(kind, file.size)) {
        next.push({
          ...createImportQueueItem({
            localId,
            filename: file.name,
            byteSize: file.size,
            mimeType: file.type,
            role: defaultRole,
          }),
          status: "failed",
          errorCode: "file_too_large",
        });
        continue;
      }
      filesRef.current.set(localId, file);
      next.push(
        createImportQueueItem({
          localId,
          filename: file.name,
          byteSize: file.size,
          mimeType: file.type,
          role: defaultRole,
        }),
      );
    }
    setItems((current) => [...current, ...next]);
    if (inputRef.current) inputRef.current.value = "";
  };

  const processQueue = () => {
    startTransition(async () => {
      setError(null);
      let questionBatchId = matchBatchId.trim() || null;
      let lastBatchId: string | null = null;
      // Process with concurrency 2; mutate a local copy between rounds.
      let snapshot = items.map((item) => ({ ...item }));
      const setSnapshot = (next: ImportQueueItem[]) => {
        snapshot = next;
        setItems(next.map((item) => ({ ...item })));
      };

      while (snapshot.some((item) => item.status === "queued")) {
        const batch = takeImportQueueBatch(snapshot, 2);
        if (batch.length === 0) break;
        await Promise.all(
          batch.map(async (item) => {
            const file = filesRef.current.get(item.localId);
            if (!file) {
              setSnapshot(
                snapshot.map((row) =>
                  row.localId === item.localId ? { ...row, status: "failed", errorCode: "missingFile", progress: 100 } : row,
                ),
              );
              return;
            }
            setSnapshot(
              snapshot.map((row) =>
                row.localId === item.localId ? { ...row, status: "uploading", progress: 15, errorCode: null } : row,
              ),
            );

            const kind = detectImportFileKind(file.name, file.type);
            let result: ImportUploadState;

            if (kind === "pdf") {
              // Signed private storage — file bytes never enter the ~12 MB server-action body.
              const contentSha256 = await sha256Hex(file);
              const begun = await beginImportPdfSignedUploadAction({
                filename: file.name,
                byteSize: file.size,
                contentSha256,
                documentRole: item.role,
                examPaperId: item.role === "answers" ? null : examPaperId,
                matchBatchId: item.role === "answers" ? questionBatchId : null,
              });
              if (begun.status !== "ok") {
                setSnapshot(
                  snapshot.map((row) =>
                    row.localId === item.localId
                      ? { ...row, status: "failed", errorCode: begun.error, progress: 100 }
                      : row,
                  ),
                );
                return;
              }
              if (begun.resume) {
                result = { batchId: begun.batchId, resume: true, role: item.role };
              } else {
                setSnapshot(
                  snapshot.map((row) =>
                    row.localId === item.localId ? { ...row, status: "uploading", progress: 40, batchId: begun.batchId } : row,
                  ),
                );
                const uploaded = await createSupabaseBrowserClient()
                  .storage.from(begun.bucket)
                  .uploadToSignedUrl(begun.storagePath, begun.token, file, {
                    contentType: "application/pdf",
                    upsert: false,
                  });
                if (uploaded.error) {
                  await abortImportPdfSignedUploadAction(begun.batchId);
                  setSnapshot(
                    snapshot.map((row) =>
                      row.localId === item.localId
                        ? { ...row, status: "failed", errorCode: "storageFailed", progress: 100 }
                        : row,
                    ),
                  );
                  return;
                }
                setSnapshot(
                  snapshot.map((row) =>
                    row.localId === item.localId ? { ...row, status: "extracting", progress: 70 } : row,
                  ),
                );
                result = await finalizeImportPdfSignedUploadAction({
                  batchId: begun.batchId,
                  documentRole: item.role,
                  matchBatchId: item.role === "answers" ? questionBatchId : null,
                });
              }
            } else {
              const formData = new FormData();
              formData.set("file", file);
              formData.set("documentRole", item.role);
              formData.set("queue", "1");
              if (examPaperId && item.role !== "answers") formData.set("examPaperId", examPaperId);
              if (item.role === "answers" && questionBatchId) formData.set("matchBatchId", questionBatchId);
              setSnapshot(
                snapshot.map((row) =>
                  row.localId === item.localId ? { ...row, status: "extracting", progress: 55 } : row,
                ),
              );
              result = await action({}, formData);
            }

            if (result.error) {
              setSnapshot(
                snapshot.map((row) =>
                  row.localId === item.localId
                    ? { ...row, status: "failed", errorCode: result.error ?? "uploadFailed", progress: 100 }
                    : row,
                ),
              );
              return;
            }
            if (result.batchId) {
              lastBatchId = result.batchId;
              if (item.role === "questions" || item.role === "combined") questionBatchId = result.batchId;
            }
            setSnapshot(
              snapshot.map((row) =>
                row.localId === item.localId
                  ? { ...row, status: "review", progress: 100, batchId: result.batchId ?? null }
                  : row,
              ),
            );
          }),
        );
      }

      router.refresh();
      const failed = snapshot.filter((item) => item.status === "failed");
      if (failed.length && !lastBatchId) {
        setError(failed[0].errorCode ?? "uploadFailed");
        return;
      }
      if (lastBatchId && snapshot.every((item) => item.status !== "queued" && item.status !== "uploading" && item.status !== "extracting")) {
        router.push(`${adminRoutes.questions}/import/${lastBatchId}`);
      }
    });
  };

  return (
    <div className={styles.uploadBox}>
      <h2 className={styles.sectionHeading}>{t("uploadHeading")}</h2>
      <p className={styles.hint}>{t("formatHint")}</p>
      <p className={styles.hint}>{t("journeyHint")}</p>
      <label>
        <span className={common.label}>{t("defaultRoleLabel")}</span>
        <select
          className={common.input}
          value={defaultRole}
          onChange={(event) => setDefaultRole(event.target.value as ImportDocumentRole)}
        >
          <option value="combined">{t("roles.combined")}</option>
          <option value="questions">{t("roles.questions")}</option>
          <option value="answers">{t("roles.answers")}</option>
        </select>
      </label>
      {defaultRole === "answers" ? (
        <label>
          <span className={common.label}>{t("matchBatchLabel")}</span>
          <input
            className={common.input}
            value={matchBatchId}
            onChange={(event) => setMatchBatchId(event.target.value)}
            placeholder={t("matchBatchPlaceholder")}
          />
        </label>
      ) : null}
      <label>
        <span className={common.label}>{t("fileLabel")}</span>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
          className={common.input}
          onChange={(event) => addFiles(event.target.files)}
        />
      </label>
      {items.length ? (
        <ul className={styles.queueList} data-testid="import-upload-queue">
          {items.map((item) => (
            <li key={item.localId} className={styles.queueItem} data-status={item.status}>
              <div>
                <p className={styles.queueName}>{item.filename}</p>
                <p className={styles.hint}>
                  {t(`roles.${item.role}`)} · {t(`queueStatus.${item.status}`)}
                  {item.errorCode ? ` · ${t(`errors.${item.errorCode}` as "errors.permission")}` : null}
                </p>
              </div>
              <label>
                <span className={styles.srOnly}>{t("roleLabel")}</span>
                <select
                  className={common.input}
                  value={item.role}
                  disabled={item.status !== "queued"}
                  onChange={(event) => updateItem(item.localId, { role: event.target.value as ImportDocumentRole })}
                >
                  <option value="combined">{t("roles.combined")}</option>
                  <option value="questions">{t("roles.questions")}</option>
                  <option value="answers">{t("roles.answers")}</option>
                </select>
              </label>
              <button
                type="button"
                className={common.buttonSecondary}
                disabled={pending || item.status === "uploading" || item.status === "extracting"}
                onClick={() => {
                  filesRef.current.delete(item.localId);
                  setItems((current) => current.filter((row) => row.localId !== item.localId));
                }}
              >
                <X aria-hidden="true" size={14} />
                {item.status === "failed" ? t("retryRemove") : t("queueRemove")}
              </button>
              {item.status === "failed" ? (
                <button
                  type="button"
                  className={common.buttonSecondary}
                  disabled={pending}
                  onClick={() => updateItem(item.localId, { status: "queued", errorCode: null, progress: 0 })}
                >
                  {t("queueRetry")}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {error ? <p className={styles.error} role="alert">{t(`errors.${error}` as "errors.permission")}</p> : null}
      <button
        type="button"
        className={common.button}
        disabled={pending || !items.some((item) => item.status === "queued")}
        aria-busy={pending || undefined}
        onClick={processQueue}
      >
        <Upload aria-hidden="true" size={16} /> {pending ? t("uploading") : t("uploadAction")}
      </button>
    </div>
  );
}
