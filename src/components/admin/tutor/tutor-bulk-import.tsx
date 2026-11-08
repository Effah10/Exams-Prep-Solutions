"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FileText, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import {
  abortTutorBulkCurriculumAction,
  beginTutorBulkCurriculumAction,
  completeTutorBulkCurriculumAction,
  lookupTutorBulkPdfAction,
  resignTutorBulkCurriculumAction,
  revalidateTutorBulkImportItemAction,
  saveTutorBulkWorkspaceAction,
  stageTutorBulkPdfAction,
} from "@/lib/admin/tutor-bulk-import-actions";
import {
  createTutorBulkImportItem,
  fileMatchesTutorBulkImportItem,
  hydrateTutorBulkImportItem,
  persistTutorBulkImport,
  readPersistedTutorBulkImport,
  runTutorBulkImportQueue,
  summarizeTutorBulkImport,
  tutorBulkImportEligibleFiles,
  tutorBulkImportNeedsFileReselect,
  tutorBulkImportPath,
  tutorBulkImportRetryEligible,
  tutorBulkImportStorageKey,
  type TutorBulkImportFailureCode,
  type TutorBulkImportItem,
} from "@/lib/tutor/knowledge/bulk-import.ts";
import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "@/lib/tutor/knowledge/import-suggest.ts";
import { TUTOR_BULK_IMPORT_CONCURRENCY, TUTOR_CURRICULUM_BUCKET, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_RESOURCE_KINDS, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options.ts";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/utils/cn";

type SubjectOption = { id: string; name: string };

type ReviewFields = {
  documentTitle: string;
  subjectId: string;
  countryCode: string;
  curriculumCode: string;
  levelCode: string;
  languageCode: string;
  resourceKind: TutorResourceKind | "";
  provenanceLabel: string;
  confirmed: boolean;
  subjectMapping: "matched" | "unsupported" | "missing" | "unmatched" | "";
  suggestedSubjectLabel: string;
};

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function sha256Hex(file: File) {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function errorKey(code: string) {
  const known = [
    "invalid", "forbidden", "unavailable", "encrypted", "scanned", "malformed", "too_large", "too_many_pages",
    "too_long", "timeout", "unsupported", "configuration", "curriculum_too_large", "curriculum_too_many_pages",
    "duplicate", "busy", "review", "generic",
  ];
  return (known.includes(code) ? `errors.${code}` : "errors.generic") as "errors.generic";
}

function blankReview(): ReviewFields {
  return {
    documentTitle: "",
    subjectId: "",
    countryCode: "",
    curriculumCode: "",
    levelCode: "",
    languageCode: "en",
    resourceKind: "",
    provenanceLabel: "",
    confirmed: false,
    subjectMapping: "",
    suggestedSubjectLabel: "",
  };
}

function reviewFromItem(item: TutorBulkImportItem, subjects: readonly SubjectOption[]): ReviewFields {
  const suggestion = item.suggestion ?? suggestTutorImportMetadata(item.filename);
  const matched = matchTutorImportSubjectId(suggestion.subject, subjects);
  return {
    documentTitle: suggestion.title,
    subjectId: matched.subjectId,
    countryCode: suggestion.countryCode,
    curriculumCode: suggestion.curriculumCode,
    levelCode: suggestion.levelCode === "shs1" || suggestion.levelCode === "shs2" || suggestion.levelCode === "shs3" ? "shs" : suggestion.levelCode,
    languageCode: suggestion.languageCode || "en",
    resourceKind: suggestion.resourceKind.kind ?? "",
    provenanceLabel: "",
    confirmed: false,
    subjectMapping: matched.mapping,
    suggestedSubjectLabel: suggestion.subject.status === "missing" ? "" : suggestion.subject.label ?? "",
  };
}

export function TutorBulkImport({
  subjects,
  basePath,
  canPublish,
  adminUserId,
  environmentHost,
}: {
  subjects: SubjectOption[];
  basePath: string;
  canPublish: boolean;
  adminUserId: string;
  environmentHost: string;
}) {
  const t = useTranslations("admin.tutorSources");
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const reselectInputRef = useRef<HTMLInputElement>(null);
  const reselectTargetRef = useRef<string | null>(null);
  const filesRef = useRef<Map<string, File>>(new Map());
  const cancelledRef = useRef<Set<string>>(new Set());
  const runningRef = useRef(false);
  const itemsRef = useRef<TutorBulkImportItem[]>([]);
  const storageKey = useMemo(
    () => tutorBulkImportStorageKey({ adminUserId, environmentHost }),
    [adminUserId, environmentHost],
  );
  const [items, setItems] = useState<TutorBulkImportItem[]>([]);
  const [reviews, setReviews] = useState<Record<string, ReviewFields>>({});
  const [selected, setSelected] = useState<Record<string, true>>({});
  const [defaults, setDefaults] = useState<ReviewFields>(blankReview());
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [filePresence, setFilePresence] = useState(0);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      const persisted = readPersistedTutorBulkImport(window.localStorage.getItem(storageKey));
      if (!persisted?.items.length) {
        if (!cancelled) setHydrated(true);
        return;
      }
      const restored: TutorBulkImportItem[] = [];
      for (const row of persisted.items) {
        if (row.originalId || row.curriculumFileId) {
          const checked = await revalidateTutorBulkImportItemAction({
            originalId: row.originalId,
            curriculumFileId: row.curriculumFileId,
            contentSha256: row.contentSha256,
          });
          if (cancelled) return;
          if (checked.status === "ok") {
            const item = hydrateTutorBulkImportItem(row, {
              server: {
                contentSha256: checked.contentSha256,
                originalId: checked.originalId,
                curriculumFileId: checked.curriculumFileId,
                sourceId: checked.sourceId,
                pageCount: checked.pageCount,
                rangeStart: checked.rangeStart,
                rangeEnd: checked.rangeEnd,
                extractionNotes: checked.extractionNotes,
              },
            });
            item.suggestion = suggestTutorImportMetadata(item.filename);
            restored.push(item);
            continue;
          }
          if (row.status === "failed" || row.status === "queued" || row.status === "cancelled") {
            const item = hydrateTutorBulkImportItem(row);
            item.suggestion = suggestTutorImportMetadata(item.filename);
            if (row.curriculumFileId) item.curriculumFileId = row.curriculumFileId;
            restored.push(item);
            continue;
          }
          continue;
        }
        const item = hydrateTutorBulkImportItem(row);
        item.suggestion = suggestTutorImportMetadata(item.filename);
        restored.push(item);
      }
      if (cancelled) return;
      setItems(restored);
      setReviews(Object.fromEntries(restored.map((item) => [item.localId, reviewFromItem(item, subjects)])));
      setHydrated(true);
      setFilePresence((value) => value + 1);
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, [storageKey, subjects]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(storageKey, JSON.stringify(persistTutorBulkImport(items)));
  }, [hydrated, items, storageKey]);

  const summary = useMemo(() => summarizeTutorBulkImport(items), [items]);
  const retryTargets = useMemo(
    () => items.filter((item) => tutorBulkImportRetryEligible(item, filesRef.current.has(item.localId))),
    // filePresence invalidates when files are attached/detached during the session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, filePresence],
  );

  const patchItem = useCallback((localId: string, patch: Partial<TutorBulkImportItem>) => {
    setItems((current) => current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  }, []);

  const removeItem = useCallback((localId: string) => {
    cancelledRef.current.add(localId);
    filesRef.current.delete(localId);
    setItems((current) => current.filter((item) => item.localId !== localId));
    setReviews((current) => {
      const next = { ...current };
      delete next[localId];
      return next;
    });
    setSelected((current) => {
      const next = { ...current };
      delete next[localId];
      return next;
    });
    setFilePresence((value) => value + 1);
  }, []);

  const enqueue = useCallback((fileList: FileList | File[]) => {
    const pdfs = tutorBulkImportEligibleFiles([...fileList]);
    if (pdfs.length === 0) {
      setMessage(t("bulkImport.pdfOnly"));
      return;
    }
    const nextItems: TutorBulkImportItem[] = [];
    const nextReviews: Record<string, ReviewFields> = {};
    for (const file of pdfs) {
      const localId = `${file.name}:${file.size}:${file.lastModified}:${crypto.randomUUID()}`;
      filesRef.current.set(localId, file);
      const item = createTutorBulkImportItem({ localId, filename: file.name, byteSize: file.size });
      item.suggestion = suggestTutorImportMetadata(file.name);
      nextItems.push(item);
      nextReviews[localId] = reviewFromItem(item, subjects);
    }
    setItems((current) => [...current, ...nextItems]);
    setReviews((current) => ({ ...current, ...nextReviews }));
    setFilePresence((value) => value + 1);
    setMessage(null);
  }, [subjects, t]);

  async function attachReselectedFile(localId: string, file: File) {
    const current = itemsRef.current.find((item) => item.localId === localId);
    if (!current) return;
    if (!/\.pdf$/i.test(file.name)) {
      setMessage(t("bulkImport.pdfOnly"));
      return;
    }
    const sha = await sha256Hex(file);
    if (!fileMatchesTutorBulkImportItem(file, current, sha)) {
      setMessage(t("bulkImport.reselectMismatch", { filename: current.filename }));
      return;
    }
    filesRef.current.set(localId, file);
    cancelledRef.current.delete(localId);
    patchItem(localId, {
      contentSha256: current.contentSha256 ?? sha,
      status: current.status === "failed" ? "failed" : "queued",
      errorCode: current.status === "failed" ? current.errorCode : null,
    });
    setFilePresence((value) => value + 1);
    setMessage(t("bulkImport.reselectReady", { filename: current.filename }));
  }

  async function processCurriculumFile(item: TutorBulkImportItem, file: File, contentSha256: string) {
    let fileId = item.curriculumFileId;
    let storagePath: string | null = null;
    let token: string | null = null;

    if (fileId) {
      const resumed = await resignTutorBulkCurriculumAction(fileId);
      if (resumed.status === "ready" || resumed.status === "uploaded") {
        patchItem(item.localId, { status: "extracting", contentSha256, curriculumFileId: fileId, progress: 70, errorCode: null });
        const completed = await completeTutorBulkCurriculumAction(fileId, file.name);
        if (completed.status !== "ok") {
          patchItem(item.localId, { status: "failed", errorCode: completed.code as TutorBulkImportFailureCode, contentSha256, curriculumFileId: fileId, progress: 0 });
          return;
        }
        patchItem(item.localId, {
          contentSha256: completed.contentSha256,
          status: completed.identicalReuse ? "duplicate" : completed.incomplete ? "incomplete" : "staged",
          progress: 100,
          originalId: completed.originalId,
          curriculumFileId: completed.curriculumFileId,
          sourceId: completed.sourceId,
          pageCount: completed.pageCount,
          extractedPageStart: completed.extractedPageStart,
          extractedPageEnd: completed.extractedPageEnd,
          pendingPageStart: completed.pendingPageStart,
          pendingPageEnd: completed.pendingPageEnd,
          identicalReuse: completed.identicalReuse,
          suggestion: completed.suggestion,
          errorCode: null,
        });
        setReviews((current) => ({
          ...current,
          [item.localId]: reviewFromItem({ ...item, suggestion: completed.suggestion, contentSha256: completed.contentSha256 }, subjects),
        }));
        return;
      }
      if (resumed.status === "ok") {
        storagePath = resumed.storagePath;
        token = resumed.token;
        fileId = resumed.fileId;
      } else {
        fileId = null;
      }
    }

    if (!fileId || !storagePath || !token) {
      patchItem(item.localId, { status: "uploading", contentSha256, progress: 25, errorCode: null });
      const begun = await beginTutorBulkCurriculumAction(file.name, file.size, contentSha256);
      if (begun.status === "reuse") {
        patchItem(item.localId, {
          contentSha256: begun.contentSha256,
          status: begun.originalId ? "duplicate" : "incomplete",
          progress: 100,
          originalId: begun.originalId,
          curriculumFileId: begun.curriculumFileId,
          sourceId: begun.sourceId,
          pageCount: begun.pageCount,
          identicalReuse: true,
          suggestion: suggestTutorImportMetadata(file.name),
          errorCode: null,
        });
        return;
      }
      if (begun.status !== "ok") {
        patchItem(item.localId, { status: "failed", errorCode: begun.code as TutorBulkImportFailureCode, contentSha256, progress: 0 });
        return;
      }
      fileId = begun.fileId;
      storagePath = begun.storagePath;
      token = begun.token;
      patchItem(item.localId, { curriculumFileId: fileId, contentSha256, status: "uploading", progress: 35, errorCode: null });
    }

    if (cancelledRef.current.has(item.localId)) {
      await abortTutorBulkCurriculumAction(fileId);
      patchItem(item.localId, { status: "cancelled", contentSha256, curriculumFileId: null, progress: 0 });
      return;
    }

    const uploaded = await createSupabaseBrowserClient().storage.from(TUTOR_CURRICULUM_BUCKET).uploadToSignedUrl(storagePath, token, file, {
      contentType: "application/pdf",
      upsert: false,
    });
    if (uploaded.error) {
      await abortTutorBulkCurriculumAction(fileId);
      patchItem(item.localId, { status: "failed", errorCode: "unavailable", contentSha256, curriculumFileId: null, progress: 0 });
      return;
    }
    patchItem(item.localId, { status: "extracting", curriculumFileId: fileId, progress: 70 });
    const completed = await completeTutorBulkCurriculumAction(fileId, file.name);
    if (completed.status !== "ok") {
      patchItem(item.localId, { status: "failed", errorCode: completed.code as TutorBulkImportFailureCode, contentSha256, curriculumFileId: fileId, progress: 0 });
      return;
    }
    patchItem(item.localId, {
      contentSha256: completed.contentSha256,
      status: completed.identicalReuse ? "duplicate" : completed.incomplete ? "incomplete" : "staged",
      progress: 100,
      originalId: completed.originalId,
      curriculumFileId: completed.curriculumFileId,
      sourceId: completed.sourceId,
      pageCount: completed.pageCount,
      extractedPageStart: completed.extractedPageStart,
      extractedPageEnd: completed.extractedPageEnd,
      pendingPageStart: completed.pendingPageStart,
      pendingPageEnd: completed.pendingPageEnd,
      identicalReuse: completed.identicalReuse,
      suggestion: completed.suggestion,
      errorCode: null,
    });
    setReviews((current) => ({
      ...current,
      [item.localId]: reviewFromItem({ ...item, suggestion: completed.suggestion, contentSha256: completed.contentSha256 }, subjects),
    }));
  }

  async function processOne(item: TutorBulkImportItem) {
    if (cancelledRef.current.has(item.localId)) {
      patchItem(item.localId, { status: "cancelled", progress: 0 });
      return;
    }
    const file = filesRef.current.get(item.localId);
    if (!file) {
      if (item.originalId || (item.curriculumFileId && item.identicalReuse)) return;
      patchItem(item.localId, { status: "failed", errorCode: item.errorCode ?? "invalid", progress: 0 });
      return;
    }
    if (file.size > TUTOR_MAX_CURRICULUM_BYTES) {
      patchItem(item.localId, { status: "failed", errorCode: "curriculum_too_large", progress: 0 });
      return;
    }
    patchItem(item.localId, { status: "hashing", progress: 10, errorCode: null });
    const contentSha256 = await sha256Hex(file);
    if (item.contentSha256 && item.contentSha256 !== contentSha256) {
      patchItem(item.localId, { status: "failed", errorCode: "invalid", progress: 0 });
      setMessage(t("bulkImport.reselectMismatch", { filename: item.filename }));
      return;
    }
    if (cancelledRef.current.has(item.localId)) {
      patchItem(item.localId, { status: "cancelled", contentSha256, progress: 0 });
      return;
    }
    const lookedUp = await lookupTutorBulkPdfAction(contentSha256);
    if (lookedUp.status === "ok" && lookedUp.kind !== "absent") {
      const suggestion = suggestTutorImportMetadata(file.name);
      patchItem(item.localId, {
        contentSha256,
        status: lookedUp.kind === "curriculum" && !lookedUp.originalId ? "incomplete" : "duplicate",
        progress: 100,
        originalId: lookedUp.originalId,
        curriculumFileId: lookedUp.curriculumFileId,
        sourceId: lookedUp.sourceId,
        pageCount: lookedUp.pageCount,
        extractedPageStart: lookedUp.rangeStart,
        extractedPageEnd: lookedUp.rangeEnd,
        identicalReuse: true,
        suggestion,
        errorCode: null,
      });
      setReviews((current) => ({ ...current, [item.localId]: reviewFromItem({ ...item, suggestion, contentSha256 }, subjects) }));
      return;
    }

    const path = tutorBulkImportPath(file.size);
    if (path === "too_large") {
      patchItem(item.localId, { status: "failed", errorCode: "curriculum_too_large", contentSha256, progress: 0 });
      return;
    }

    if (path === "original") {
      patchItem(item.localId, { status: "extracting", contentSha256, progress: 40, errorCode: null });
      const body = new FormData();
      body.set("file", file);
      const staged = await stageTutorBulkPdfAction(body);
      if (staged.status !== "ok") {
        patchItem(item.localId, { status: "failed", errorCode: staged.code as TutorBulkImportFailureCode, contentSha256, progress: 0 });
        return;
      }
      patchItem(item.localId, {
        contentSha256: staged.contentSha256,
        status: staged.identicalReuse ? "duplicate" : staged.incomplete ? "incomplete" : "staged",
        progress: 100,
        originalId: staged.originalId,
        curriculumFileId: staged.curriculumFileId,
        sourceId: staged.sourceId,
        pageCount: staged.pageCount,
        extractedPageStart: staged.extractedPageStart,
        extractedPageEnd: staged.extractedPageEnd,
        pendingPageStart: staged.pendingPageStart,
        pendingPageEnd: staged.pendingPageEnd,
        identicalReuse: staged.identicalReuse,
        suggestion: staged.suggestion,
        errorCode: null,
      });
      setReviews((current) => ({ ...current, [item.localId]: reviewFromItem({ ...item, suggestion: staged.suggestion, contentSha256: staged.contentSha256 }, subjects) }));
      return;
    }

    await processCurriculumFile(item, file, contentSha256);
  }

  async function startQueue(targets?: TutorBulkImportItem[]) {
    if (runningRef.current) return;
    const queue = (targets ?? itemsRef.current).filter((item) => {
      if (targets) return tutorBulkImportRetryEligible(item, filesRef.current.has(item.localId));
      return item.status === "queued" && filesRef.current.has(item.localId);
    });
    if (queue.length === 0) return;
    runningRef.current = true;
    setRunning(true);
    setMessage(null);
    await runTutorBulkImportQueue(queue, TUTOR_BULK_IMPORT_CONCURRENCY, async (item) => {
      try {
        await processOne(item);
      } catch (error) {
        console.error("[tutor-bulk-import]", error);
        patchItem(item.localId, { status: "failed", errorCode: "generic", progress: 0 });
      }
    }, {
      isCancelled: (item) => cancelledRef.current.has(item.localId),
    });
    runningRef.current = false;
    setRunning(false);
  }

  function cancelPending() {
    for (const item of itemsRef.current) {
      if (item.status === "queued" || item.status === "hashing" || item.status === "uploading" || item.status === "extracting") {
        cancelledRef.current.add(item.localId);
        patchItem(item.localId, { status: "cancelled" });
      }
    }
  }

  function applyDefaultsToSelected() {
    setReviews((current) => {
      const next = { ...current };
      for (const localId of Object.keys(selected)) {
        const row = next[localId] ?? blankReview();
        next[localId] = {
          ...row,
          documentTitle: defaults.documentTitle || row.documentTitle,
          subjectId: defaults.subjectId || row.subjectId,
          countryCode: defaults.countryCode || row.countryCode,
          curriculumCode: defaults.curriculumCode || row.curriculumCode,
          levelCode: defaults.levelCode || row.levelCode,
          languageCode: defaults.languageCode || row.languageCode,
          resourceKind: defaults.resourceKind || row.resourceKind,
          provenanceLabel: defaults.provenanceLabel || row.provenanceLabel,
          confirmed: false,
        };
      }
      return next;
    });
  }

  async function saveSelectedMetadata() {
    const targets = items.filter((item) => selected[item.localId] && item.originalId);
    let saved = 0;
    let failed = 0;
    for (const item of targets) {
      const review = reviews[item.localId];
      if (!review?.confirmed || !item.originalId) {
        failed += 1;
        continue;
      }
      const result = await saveTutorBulkWorkspaceAction({
        originalId: item.originalId,
        documentTitle: review.documentTitle,
        subjectId: review.subjectId,
        resourceKind: review.resourceKind,
        countryCode: review.countryCode,
        curriculumCode: review.curriculumCode,
        levelCode: review.levelCode,
        languageCode: review.languageCode,
        provenanceLabel: review.provenanceLabel,
        provenanceNote: item.pendingPageStart
          ? t("bulkImport.incompleteNote", { start: item.pendingPageStart, end: item.pendingPageEnd ?? item.pendingPageStart, total: item.pageCount ?? 0 })
          : "",
        expectedRevision: null,
        metadataConfirmed: true,
      });
      if (result.status === "ok") {
        saved += 1;
        patchItem(item.localId, { metadataConfirmed: true });
      } else failed += 1;
    }
    setMessage(t("bulkImport.saveSummary", { saved, failed }));
    router.refresh();
  }

  const kindOptions = [
    { value: "", label: t("selectKind") },
    ...TUTOR_RESOURCE_KINDS.map((kind) => ({
      value: kind,
      label: t(`kind.${kind === "syllabus_objective" ? "syllabus" : kind === "teaching_explanation" ? "teaching" : kind}`),
    })),
  ];

  return (
    <div className={styles.page}>
      <header className={styles.head}>
        <div>
          <h1 className={styles.title}>{t("bulkImport.title")}</h1>
          <p className={styles.subtitle}>{t("bulkImport.subtitle")}</p>
        </div>
        <Button href={basePath} variant="secondary" shape="pill">{t("backToSources")}</Button>
      </header>

      <div
        className={cn(styles.card, styles.drop, dragOver && styles.dropActive)}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDragOver(false);
          enqueue(event.dataTransfer.files);
        }}
      >
        <input
          ref={inputRef}
          className={styles.fileInput}
          type="file"
          accept="application/pdf,.pdf"
          multiple
          aria-label={t("bulkImport.chooseFiles")}
          onChange={(event) => {
            if (event.target.files) enqueue(event.target.files);
            event.target.value = "";
          }}
        />
        <input
          ref={reselectInputRef}
          className={styles.fileInput}
          type="file"
          accept="application/pdf,.pdf"
          aria-label={t("bulkImport.reselectFile")}
          onChange={(event) => {
            const localId = reselectTargetRef.current;
            const file = event.target.files?.[0];
            event.target.value = "";
            reselectTargetRef.current = null;
            if (localId && file) void attachReselectedFile(localId, file);
          }}
        />
        <Upload aria-hidden="true" size={20} />
        <p className={styles.note}>{t("bulkImport.dropHelp")}</p>
        <Button type="button" variant="secondary" onClick={() => inputRef.current?.click()}>{t("bulkImport.chooseFiles")}</Button>
      </div>

      <div className={styles.card}>
        <div className={styles.head}>
          <p className={styles.note}>
            {t("bulkImport.queueSummary", {
              queued: summary.queued,
              active: summary.active,
              staged: summary.staged,
              incomplete: summary.incomplete,
              failed: summary.failed,
              duplicate: summary.duplicate,
            })}
          </p>
          <div className={styles.actions}>
            <Button type="button" variant="brand" pending={running} pendingLabel={t("extracting")} onClick={() => void startQueue()}>
              {t("bulkImport.start")}
            </Button>
            <Button
              type="button"
              variant="secondary"
              disabled={running || retryTargets.length === 0}
              onClick={() => void startQueue(retryTargets)}
            >
              {t("bulkImport.retryFailed")}
            </Button>
            <Button type="button" variant="secondary" disabled={running || summary.active + summary.queued === 0} onClick={cancelPending}>
              {t("bulkImport.cancelPending")}
            </Button>
          </div>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th scope="col">{t("bulkImport.columns.file")}</th>
                <th scope="col">{t("bulkImport.columns.size")}</th>
                <th scope="col">{t("bulkImport.columns.pages")}</th>
                <th scope="col">{t("bulkImport.columns.progress")}</th>
                <th scope="col">{t("bulkImport.columns.status")}</th>
                <th scope="col">{t("bulkImport.columns.open")}</th>
              </tr>
            </thead>
            <tbody>
              {items.length === 0 ? (
                <tr><td colSpan={6}>{t("bulkImport.empty")}</td></tr>
              ) : items.map((item) => {
                const needsReselect = tutorBulkImportNeedsFileReselect(item, filesRef.current.has(item.localId));
                return (
                  <tr key={item.localId}>
                    <td>
                      <div className={styles.fileMeta}>
                        <span className={styles.icon} data-kind="staged"><FileText aria-hidden="true" size={16} /></span>
                        <strong className={styles.fileName}>{item.filename}</strong>
                      </div>
                      {item.errorCode ? <p className={cn(team.status, team.statusError)}>{t(errorKey(item.errorCode))}</p> : null}
                      {needsReselect ? (
                        <p className={styles.note}>
                          {t("bulkImport.reselectHelp")}{" "}
                          <button
                            type="button"
                            className={styles.linkButton}
                            onClick={() => {
                              reselectTargetRef.current = item.localId;
                              reselectInputRef.current?.click();
                            }}
                          >
                            {t("bulkImport.reselectFile")}
                          </button>
                        </p>
                      ) : null}
                      {item.pendingPageStart ? (
                        <p className={styles.note}>
                          {t("bulkImport.pendingRange", {
                            extractedStart: item.extractedPageStart ?? 1,
                            extractedEnd: item.extractedPageEnd ?? 0,
                            pendingStart: item.pendingPageStart,
                            pendingEnd: item.pendingPageEnd ?? item.pendingPageStart,
                            total: item.pageCount ?? 0,
                          })}
                        </p>
                      ) : null}
                    </td>
                    <td>{formatSize(item.byteSize)}</td>
                    <td>{item.pageCount ?? "—"}</td>
                    <td>{item.progress}%</td>
                    <td>{t(`bulkImport.status.${item.status}`)}</td>
                    <td>
                      {item.originalId ? (
                        <Link href={`${basePath}/original/${item.originalId}`}>{t("open")}</Link>
                      ) : item.curriculumFileId && (item.status === "staged" || item.status === "incomplete" || item.status === "duplicate") ? (
                        <Link href={`${basePath}/curriculum/${item.curriculumFileId}`}>{t("bulkImport.extractRanges")}</Link>
                      ) : (
                        <button type="button" className={styles.linkButton} onClick={() => removeItem(item.localId)}>
                          <X aria-hidden="true" size={14} /> {t("bulkImport.remove")}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      <div className={styles.card}>
        <h2 className={styles.title}>{t("bulkImport.reviewTitle")}</h2>
        <p className={styles.note}>{t("bulkImport.reviewHelp")}</p>

        <div className={styles.filters}>
          <label className={team.filterLabel}>{t("bulkImport.sharedDefaults")}
            <input className={styles.input} value={defaults.documentTitle} placeholder={t("documentTitle")} onChange={(event) => setDefaults((current) => ({ ...current, documentTitle: event.target.value }))} />
          </label>
          <label className={team.filterLabel}>{t("subject")}
            <select className={styles.input} value={defaults.subjectId} onChange={(event) => setDefaults((current) => ({ ...current, subjectId: event.target.value }))}>
              <option value="">{t("selectSubject")}</option>
              {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
            </select>
          </label>
          <label className={team.filterLabel}>{t("country")}
            <select className={styles.input} value={defaults.countryCode} onChange={(event) => setDefaults((current) => ({ ...current, countryCode: event.target.value }))}>
              <option value="">{t("selectCountry")}</option>
              <option value="GH">Ghana</option>
            </select>
          </label>
          <label className={team.filterLabel}>{t("curriculum")}
            <select className={styles.input} value={defaults.curriculumCode} onChange={(event) => setDefaults((current) => ({ ...current, curriculumCode: event.target.value }))}>
              <option value="">{t("selectCurriculum")}</option>
              {TUTOR_CURRICULUM_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.labelKey)}</option>)}
            </select>
          </label>
          <label className={team.filterLabel}>{t("level")}
            <select className={styles.input} value={defaults.levelCode} onChange={(event) => setDefaults((current) => ({ ...current, levelCode: event.target.value }))}>
              <option value="">{t("selectLevel")}</option>
              {TUTOR_LEVEL_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.labelKey)}</option>)}
            </select>
          </label>
          <label className={team.filterLabel}>{t("language")}
            <select className={styles.input} value={defaults.languageCode} onChange={(event) => setDefaults((current) => ({ ...current, languageCode: event.target.value }))}>
              {TUTOR_LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{t(option.labelKey)}</option>)}
            </select>
          </label>
          <label className={team.filterLabel}>{t("materialType")}
            <select className={styles.input} value={defaults.resourceKind} onChange={(event) => setDefaults((current) => ({ ...current, resourceKind: event.target.value as TutorResourceKind | "" }))}>
              {kindOptions.map((option) => <option key={option.value || "none"} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <input className={styles.input} value={defaults.provenanceLabel} placeholder={t("publisher")} onChange={(event) => setDefaults((current) => ({ ...current, provenanceLabel: event.target.value }))} />
          <div className={styles.actions}>
            <Button type="button" variant="secondary" onClick={applyDefaultsToSelected}>{t("bulkImport.applyDefaults")}</Button>
            <Button type="button" variant="brand" onClick={() => void saveSelectedMetadata()}>{t("bulkImport.saveSelected")}</Button>
          </div>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label={t("bulk.selectAllPage")}
                    checked={items.filter((item) => item.originalId).length > 0 && items.filter((item) => item.originalId).every((item) => selected[item.localId])}
                    onChange={(event) => {
                      if (!event.target.checked) {
                        setSelected({});
                        return;
                      }
                      setSelected(Object.fromEntries(items.filter((item) => item.originalId).map((item) => [item.localId, true as const])));
                    }}
                  />
                </th>
                <th scope="col">{t("documentTitle")}</th>
                <th scope="col">{t("subject")}</th>
                <th scope="col">{t("materialType")}</th>
                <th scope="col">{t("bulkImport.columns.flags")}</th>
                <th scope="col">{t("bulkImport.columns.confirm")}</th>
              </tr>
            </thead>
            <tbody>
              {items.filter((item) => item.originalId).map((item) => {
                const review = reviews[item.localId] ?? blankReview();
                return (
                  <tr key={`review-${item.localId}`}>
                    <td>
                      <input
                        type="checkbox"
                        checked={Boolean(selected[item.localId])}
                        aria-label={t("bulk.selectRow", { title: item.filename })}
                        onChange={(event) => setSelected((current) => {
                          const next = { ...current };
                          if (event.target.checked) next[item.localId] = true;
                          else delete next[item.localId];
                          return next;
                        })}
                      />
                    </td>
                    <td>
                      <input
                        className={styles.input}
                        value={review.documentTitle}
                        onChange={(event) => setReviews((current) => ({ ...current, [item.localId]: { ...review, documentTitle: event.target.value, confirmed: false } }))}
                      />
                    </td>
                    <td>
                      <select
                        className={styles.input}
                        aria-label={t("subject")}
                        value={review.subjectId}
                        onChange={(event) => setReviews((current) => ({ ...current, [item.localId]: { ...review, subjectId: event.target.value, confirmed: false } }))}
                      >
                        <option value="">{t("selectSubject")}</option>
                        {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                      </select>
                    </td>
                    <td>
                      <select
                        className={styles.input}
                        aria-label={t("materialType")}
                        value={review.resourceKind}
                        onChange={(event) => setReviews((current) => ({ ...current, [item.localId]: { ...review, resourceKind: event.target.value as TutorResourceKind | "", confirmed: false } }))}
                      >
                        {kindOptions.map((option) => <option key={option.value || "none"} value={option.value}>{option.label}</option>)}
                      </select>
                    </td>
                    <td>
                      {review.subjectMapping === "unsupported" || review.subjectMapping === "unmatched" || review.subjectMapping === "missing" ? (
                        <p className={cn(team.status, team.statusError)}>{t("bulkImport.subjectFlag", { label: review.suggestedSubjectLabel || t("subjectMissing") })}</p>
                      ) : null}
                      {item.suggestion?.resourceKind.note ? <p className={styles.note}>{item.suggestion.resourceKind.note}</p> : null}
                      {item.status === "incomplete" ? <p className={cn(team.status, team.statusError)}>{t("bulkImport.incompleteFlag")}</p> : null}
                    </td>
                    <td>
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={review.confirmed}
                          onChange={(event) => setReviews((current) => ({ ...current, [item.localId]: { ...review, confirmed: event.target.checked } }))}
                        />
                        {t("bulkImport.confirmRow")}
                      </label>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {canPublish ? (
          <p className={styles.note}>
            {t("bulkImport.approveHelp")}{" "}
            <Link href={basePath}>{t("bulkImport.approveLink")}</Link>
          </p>
        ) : null}
        {message ? <p className={styles.note} role="status">{message}</p> : null}
      </div>
    </div>
  );
}
