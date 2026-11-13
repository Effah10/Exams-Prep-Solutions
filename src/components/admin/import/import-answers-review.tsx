"use client";

import { FileUp } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useMemo, useRef, useState, useTransition } from "react";

import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import type { AnswerKeyEntry } from "@/lib/import/answer-key";
import type { AnswerMatchSummary } from "@/lib/import/answer-match";
import {
  abortImportPdfSignedUploadAction,
  beginImportPdfSignedUploadAction,
  finalizeImportPdfSignedUploadAction,
  uploadImportDocxAction,
} from "@/lib/import/import-batch-actions";
import type { ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import { detectImportFileKind, importFileWithinLimit } from "@/lib/import/import-queue";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";

const ENTRY_LIMIT = 40;

async function sha256Hex(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function entryLabel(entry: AnswerKeyEntry) {
  const parts = [
    entry.exam !== "unknown" ? entry.exam : null,
    entry.year ? String(entry.year) : null,
    entry.questionNumber != null ? `Q${entry.questionNumber}` : null,
    entry.answerLabel ? `${entry.answerLabel}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : entry.sourceText.slice(0, 80);
}

function summaryCounts(summary: AnswerMatchSummary | null, answerKey: ImportBatchRecord["answerKey"]) {
  if (summary) {
    return {
      matched: summary.matched.length,
      conflicts: summary.conflicts.length + summary.ambiguous.length,
      unmatched: summary.unmatchedAnswers.length + summary.unmatchedQuestions.length,
      total: answerKey?.entries.length ?? 0,
    };
  }
  const total = answerKey?.entries.length ?? 0;
  return { matched: 0, conflicts: answerKey?.conflicts.length ?? 0, unmatched: answerKey?.unmatched.length ?? 0, total };
}

export function AttachAnswersForm({ matchBatchId, compact = false }: { matchBatchId: string; compact?: boolean }) {
  const t = useTranslations("admin.import.answersReview");
  const tImport = useTranslations("admin.import");
  const tErrors = useTranslations("admin.import.errors");
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const upload = (file: File) => {
    startTransition(async () => {
      setError(null);
      const kind = detectImportFileKind(file.name, file.type);
      if (kind === "unsupported") {
        setError("unsupportedFormat");
        return;
      }
      if (!importFileWithinLimit(kind, file.size)) {
        setError("file_too_large");
        return;
      }

      if (kind === "pdf") {
        const contentSha256 = await sha256Hex(file);
        const begun = await beginImportPdfSignedUploadAction({
          filename: file.name,
          byteSize: file.size,
          contentSha256,
          documentRole: "answers",
          examPaperId: null,
          matchBatchId,
        });
        if (begun.status !== "ok") {
          setError(begun.error ?? "uploadFailed");
          return;
        }
        if (!begun.resume) {
          const uploaded = await createSupabaseBrowserClient()
            .storage.from(begun.bucket)
            .uploadToSignedUrl(begun.storagePath, begun.token, file, { contentType: "application/pdf", upsert: false });
          if (uploaded.error) {
            await abortImportPdfSignedUploadAction(begun.batchId);
            setError("storageFailed");
            return;
          }
        }
        const result = await finalizeImportPdfSignedUploadAction({
          batchId: begun.batchId,
          documentRole: "answers",
          matchBatchId,
        });
        if (result.error || !result.batchId) {
          setError(result.error ?? "uploadFailed");
          return;
        }
        router.refresh();
        return;
      }

      const formData = new FormData();
      formData.set("file", file);
      formData.set("documentRole", "answers");
      formData.set("matchBatchId", matchBatchId);
      formData.set("queue", "1");
      const result = await uploadImportDocxAction({}, formData);
      if (result.error || !result.batchId) {
        setError(result.error ?? "uploadFailed");
        return;
      }
      router.refresh();
    });
  };

  const body = (
    <>
      {compact ? null : (
        <h3 id="attach-answers-title" className={styles.sectionHeading}>
          {t("attachAnswers")}
        </h3>
      )}
      {compact ? null : <p className={styles.hint}>{t("attachAnswersHint")}</p>}
      <input
        ref={inputRef}
        type="file"
        className={styles.srOnly}
        accept=".docx,.pdf,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file) upload(file);
          event.target.value = "";
        }}
      />
      <button type="button" className={common.buttonSecondary} disabled={pending} onClick={() => inputRef.current?.click()}>
        <FileUp size={14} aria-hidden="true" />
        {pending ? tImport("uploading") : compact ? tImport("attachAnswersShort") : t("attachAnswers")}
      </button>
      {error ? (
        <p className={styles.error} role="alert">
          {tErrors(error as "permission")}
        </p>
      ) : null}
    </>
  );

  if (compact) {
    return (
      <section className={styles.attachFormCompact} aria-label={t("attachAnswers")}>
        {body}
      </section>
    );
  }

  return (
    <section className={styles.panel} aria-labelledby="attach-answers-title">
      {body}
    </section>
  );
}

export function ImportAnswersReview({
  batch,
  listHref,
  matchBatchId,
}: {
  batch: ImportBatchRecord;
  listHref: string;
  matchBatchId?: string;
}) {
  const t = useTranslations("admin.import.answersReview");
  const tImport = useTranslations("admin.import");
  const itemNumbers = useMemo(
    () => new Map(batch.items.map((item) => [item.id, item.sourceNumber ?? item.sequence])),
    [batch.items],
  );
  const counts = useMemo(() => summaryCounts(batch.answerMatchSummary, batch.answerKey), [batch.answerKey, batch.answerMatchSummary]);
  const problemEntries = useMemo(() => {
    const summary = batch.answerMatchSummary;
    const fromKey = batch.answerKey;
    const rows: { key: string; label: string; note?: string }[] = [];
    if (summary) {
      for (const hit of [...summary.conflicts, ...summary.ambiguous]) {
        const question = itemNumbers.get(hit.itemId);
        rows.push({
          key: hit.key,
          label: question != null ? `Q${question}${hit.answerLabel ? ` · ${hit.answerLabel}` : ""}` : hit.key,
          note: hit.notes[0],
        });
      }
      for (const entry of summary.unmatchedAnswers) {
        rows.push({ key: `ua-${entry.sourceIndex}`, label: entryLabel(entry) });
      }
    } else if (fromKey) {
      for (const conflict of fromKey.conflicts) {
        const labels = conflict.labels.join(" / ");
        rows.push({ key: conflict.key, label: conflict.key, note: `Conflicting answers ${labels}` });
      }
      for (const entry of fromKey.unmatched) {
        rows.push({ key: `um-${entry.sourceIndex}`, label: entryLabel(entry) });
      }
    }
    return rows.slice(0, ENTRY_LIMIT);
  }, [batch.answerKey, batch.answerMatchSummary, itemNumbers]);

  const answersOnly =
    batch.documentRole === "answers" || (batch.items.length === 0 && batch.answerKey != null);

  if (!answersOnly && !matchBatchId) return null;

  return (
    <div className={styles.answersReview}>
      {answersOnly ? (
        <section className={styles.panel}>
          <h2 className={styles.sectionHeading}>{t("title")}</h2>
          <p className={styles.hint}>{t("emptyQuestions")}</p>
          <dl className={styles.answerStats}>
            <div>
              <dt>{t("entriesCount")}</dt>
              <dd>{counts.total}</dd>
            </div>
            <div>
              <dt>{t("matched")}</dt>
              <dd>{counts.matched}</dd>
            </div>
            <div>
              <dt>{t("conflicts")}</dt>
              <dd>{counts.conflicts}</dd>
            </div>
            <div>
              <dt>{t("unmatched")}</dt>
              <dd>{counts.unmatched}</dd>
            </div>
          </dl>
          {problemEntries.length ? (
            <ul className={styles.answerIssueList}>
              {problemEntries.map((row) => (
                <li key={row.key}>
                  <span className={styles.answerIssueLabel}>{row.label}</span>
                  {row.note ? <span className={styles.hint}>{row.note}</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.hint}>{t("matched")}</p>
          )}
          <Link href={listHref} className={common.buttonSecondary}>
            {tImport("backToList")}
          </Link>
        </section>
      ) : null}
      {matchBatchId ? <AttachAnswersForm matchBatchId={matchBatchId} /> : null}
    </div>
  );
}
