"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FileText, Upload, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { TutorBulkFinalizeDialog, type TutorBulkFinalizeTarget } from "@/components/admin/tutor/tutor-bulk-finalize-dialog";
import {
  abortTutorBulkCurriculumAction,
  beginTutorBulkCurriculumAction,
  completeTutorBulkCurriculumAction,
  finalizeTutorBulkImportItemsAction,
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
import {
  applyTutorBulkDefaultsToReview,
  emptyTutorBulkReviewFields,
  formatYearHintNote,
  retrievalLevelFromSuggestion,
  TUTOR_BULK_IMPORT_SCOPE_DEFAULTS,
  TUTOR_CLIENT_SUPPLIED_PROVENANCE,
  tutorBulkReviewNeedsAttention,
  type TutorBulkReviewFields,
  yearHintFromSuggestion,
} from "@/lib/tutor/knowledge/bulk-import-review.ts";
import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "@/lib/tutor/knowledge/import-suggest.ts";
import { TUTOR_BULK_IMPORT_CONCURRENCY, TUTOR_CURRICULUM_BUCKET, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_RESOURCE_KINDS, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { TUTOR_PUBLISHER_SUGGESTIONS } from "@/lib/tutor/knowledge/desk-state.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options.ts";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/utils/cn";

type SubjectOption = { id: string; name: string };

type ReviewFields = TutorBulkReviewFields;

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
  return emptyTutorBulkReviewFields();
}

function reviewFromItem(item: TutorBulkImportItem, subjects: readonly SubjectOption[]): ReviewFields {
  const suggestion = item.suggestion ?? suggestTutorImportMetadata(item.filename);
  const matched = matchTutorImportSubjectId(suggestion.subject, subjects);
  const levelCode = retrievalLevelFromSuggestion(suggestion.levelCode) || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.levelCode;
  const yearHint = suggestion.yearHint ?? yearHintFromSuggestion(suggestion.levelCode);
  const base = applyTutorBulkDefaultsToReview(emptyTutorBulkReviewFields(), {
    documentTitle: suggestion.title,
    subjectId: matched.subjectId,
    countryCode: suggestion.countryCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.countryCode,
    curriculumCode: suggestion.curriculumCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.curriculumCode,
    levelCode,
    languageCode: suggestion.languageCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.languageCode,
    resourceKind: suggestion.resourceKind.kind ?? "",
    provenanceLabel: suggestion.provenance.label || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
    provenanceNote: formatYearHintNote(yearHint || "", suggestion.provenance.note ?? ""),
  }, { onlyUnset: false });
  return {
    ...base,
    yearHint: yearHint || "",
    subjectMapping: matched.mapping,
    suggestedSubjectLabel: suggestion.subject.status === "missing" ? "" : suggestion.subject.label ?? "",
    kindConfidence: suggestion.resourceKind.kind ? suggestion.resourceKind.confidence : "",
    confirmed: false,
    savedRevision: null,
    sourceId: null,
    versionId: null,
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
  const [defaults, setDefaults] = useState<ReviewFields>(() => ({
    ...blankReview(),
    ...TUTOR_BULK_IMPORT_SCOPE_DEFAULTS,
    provenanceLabel: "",
  }));
  const [editDefaults, setEditDefaults] = useState(false);
  const [running, setRunning] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeOpen, setFinalizeOpen] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const [finalizeRetryIds, setFinalizeRetryIds] = useState<string[] | null>(null);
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
        next[localId] = applyTutorBulkDefaultsToReview(row, {
          documentTitle: defaults.documentTitle,
          subjectId: defaults.subjectId,
          countryCode: defaults.countryCode,
          curriculumCode: defaults.curriculumCode,
          levelCode: defaults.levelCode,
          languageCode: defaults.languageCode,
          resourceKind: defaults.resourceKind,
          provenanceLabel: defaults.provenanceLabel || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
          provenanceNote: defaults.provenanceNote,
        }, { onlyUnset: true });
      }
      return next;
    });
  }

  const reviewableItems = useMemo(
    () => items.filter((item) => item.originalId && (item.status === "staged" || item.status === "incomplete" || item.status === "duplicate")),
    [items],
  );

  const finalizeTargets: TutorBulkFinalizeTarget[] = useMemo(() => {
    const ids = finalizeRetryIds ?? Object.keys(selected);
    return reviewableItems
      .filter((item) => ids.includes(item.localId) && item.originalId)
      .map((item) => ({
        localId: item.localId,
        filename: item.filename,
        originalId: item.originalId!,
        incomplete: item.status === "incomplete" || Boolean(item.pendingPageStart),
        pendingNote: item.pendingPageStart
          ? t("bulkImport.incompleteNote", {
            start: item.pendingPageStart,
            end: item.pendingPageEnd ?? item.pendingPageStart,
            total: item.pageCount ?? 0,
          })
          : "",
      }));
  }, [finalizeRetryIds, selected, reviewableItems, t]);

  async function runFinalize(input: { approve: boolean; reviewed: boolean }) {
    if (!input.reviewed || finalizing || finalizeTargets.length === 0) return;
    setFinalizing(true);
    setFinalizeError(null);
    const payload = finalizeTargets.map((target) => {
      const review = reviews[target.localId] ?? blankReview();
      const note = target.incomplete
        ? (review.provenanceNote.trim() || target.pendingNote)
        : review.provenanceNote;
      return {
        localId: target.localId,
        originalId: target.originalId,
        documentTitle: review.documentTitle,
        subjectId: review.subjectId,
        resourceKind: review.resourceKind as TutorResourceKind,
        countryCode: review.countryCode,
        curriculumCode: review.curriculumCode,
        levelCode: review.levelCode,
        languageCode: review.languageCode,
        provenanceLabel: review.provenanceLabel.trim() || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
        provenanceNote: note,
        incomplete: target.incomplete,
        expectedRevision: review.savedRevision,
      };
    });
    const blocked = payload.filter((row) => !row.resourceKind || !row.subjectId || !row.documentTitle.trim());
    if (blocked.length > 0) {
      setFinalizing(false);
      setFinalizeError(t("bulkImport.finalizeBlocked"));
      return;
    }
    const result = await finalizeTutorBulkImportItemsAction({
      items: payload,
      reviewedAcknowledgement: true,
      approve: input.approve,
    });
    setFinalizing(false);
    if (result.status === "error") {
      setFinalizeError(t(result.code === "forbidden" ? "errors.forbidden" : result.code === "review" ? "errors.review" : "errors.generic"));
      return;
    }
    let approved = 0;
    let saved = 0;
    const failedIds: string[] = [];
    const reasons: string[] = [];
    for (const row of result.results) {
      if (row.status === "ok") {
        if (row.approved) approved += 1;
        else saved += 1;
        patchItem(row.localId, {
          metadataConfirmed: true,
          sourceId: row.sourceId,
        });
        setReviews((current) => ({
          ...current,
          [row.localId]: {
            ...(current[row.localId] ?? blankReview()),
            savedRevision: row.contentSha256,
            sourceId: row.sourceId,
            versionId: row.versionId,
            confirmed: true,
          },
        }));
        continue;
      }
      failedIds.push(row.localId);
      reasons.push(`${row.localId}:${row.stage}:${row.code}`);
    }
    if (failedIds.length > 0) {
      setFinalizeRetryIds(failedIds);
      setSelected(Object.fromEntries(failedIds.map((id) => [id, true as const])));
      setFinalizeError(t("bulkImport.finalizePartial", { saved: saved + approved, failed: failedIds.length }));
      setMessage(t("bulkImport.finalizePartial", { saved: saved + approved, failed: failedIds.length }));
    } else {
      setFinalizeOpen(false);
      setFinalizeRetryIds(null);
      setSelected({});
      setMessage(t("bulkImport.finalizeSummary", { saved, approved, failed: 0 }));
    }
    if (reasons.length > 0) console.error("[tutor-bulk-finalize]", reasons.join("|"));
    router.refresh();
  }

  async function saveSelectedMetadata() {
    const targets = items.filter((item) => selected[item.localId] && item.originalId);
    let saved = 0;
    let failed = 0;
    for (const item of targets) {
      const review = reviews[item.localId];
      if (!item.originalId || !review || tutorBulkReviewNeedsAttention(review)) {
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
        provenanceLabel: review.provenanceLabel.trim() || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
        provenanceNote: item.pendingPageStart
          ? (review.provenanceNote.trim() || t("bulkImport.incompleteNote", { start: item.pendingPageStart, end: item.pendingPageEnd ?? item.pendingPageStart, total: item.pageCount ?? 0 }))
          : review.provenanceNote,
        expectedRevision: review.savedRevision,
        metadataConfirmed: true,
      });
      if (result.status === "ok") {
        saved += 1;
        patchItem(item.localId, { metadataConfirmed: true });
        setReviews((current) => ({
          ...current,
          [item.localId]: { ...review, savedRevision: result.contentSha256, confirmed: true },
        }));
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

        <div className={styles.scopeSummary}>
          <p className={styles.note}>
            {t("bulkImport.scopeSummary", {
              country: defaults.countryCode === "GH" ? "Ghana" : defaults.countryCode || "—",
              curriculum: defaults.curriculumCode === "wassce" ? "WASSCE" : defaults.curriculumCode || "—",
              level: defaults.levelCode === "shs" ? "SHS" : defaults.levelCode || "—",
              language: defaults.languageCode === "en" ? "English" : defaults.languageCode || "—",
            })}
          </p>
          <Button type="button" variant="secondary" onClick={() => setEditDefaults((value) => !value)}>
            {editDefaults ? t("bulkImport.hideDefaults") : t("bulkImport.editDefaults")}
          </Button>
        </div>

        {editDefaults ? (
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
            <label className={team.filterLabel}>{t("publisher")}
              <input
                className={styles.input}
                list="tutor-bulk-default-publishers"
                value={defaults.provenanceLabel}
                placeholder={TUTOR_CLIENT_SUPPLIED_PROVENANCE}
                onChange={(event) => setDefaults((current) => ({ ...current, provenanceLabel: event.target.value }))}
              />
              <datalist id="tutor-bulk-default-publishers">
                {TUTOR_PUBLISHER_SUGGESTIONS.map((name) => <option key={name} value={name} />)}
              </datalist>
            </label>
          </div>
        ) : null}

        <div className={styles.actions}>
          <Button type="button" variant="secondary" onClick={applyDefaultsToSelected}>{t("bulkImport.applyDefaults")}</Button>
          <Button type="button" variant="secondary" onClick={() => void saveSelectedMetadata()}>{t("bulkImport.saveSelected")}</Button>
          <Button
            type="button"
            variant="brand"
            disabled={Object.keys(selected).length === 0}
            onClick={() => {
              setFinalizeRetryIds(null);
              setFinalizeError(null);
              setFinalizeOpen(true);
            }}
          >
            {t("bulkImport.setDetailsApprove")}
          </Button>
        </div>

        <div className={styles.tableWrap}>
          <table className={styles.dataTable}>
            <thead>
              <tr>
                <th scope="col">
                  <input
                    type="checkbox"
                    aria-label={t("bulk.selectAllPage")}
                    checked={reviewableItems.length > 0 && reviewableItems.every((item) => selected[item.localId])}
                    onChange={(event) => {
                      if (!event.target.checked) {
                        setSelected({});
                        return;
                      }
                      setSelected(Object.fromEntries(reviewableItems.map((item) => [item.localId, true as const])));
                    }}
                  />
                </th>
                <th scope="col">{t("documentTitle")}</th>
                <th scope="col">{t("subject")}</th>
                <th scope="col">{t("materialType")}</th>
                <th scope="col">{t("bulkImport.columns.flags")}</th>
                <th scope="col">{t("bulkImport.columns.open")}</th>
              </tr>
            </thead>
            <tbody>
              {reviewableItems.map((item) => {
                const review = reviews[item.localId] ?? blankReview();
                const subjectName = subjects.find((subject) => subject.id === review.subjectId)?.name || review.suggestedSubjectLabel || "—";
                const kindLabel = review.resourceKind
                  ? t(`kind.${review.resourceKind === "syllabus_objective" ? "syllabus" : review.resourceKind === "teaching_explanation" ? "teaching" : review.resourceKind}`)
                  : "—";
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
                      <p className={styles.note}>{item.filename}</p>
                    </td>
                    <td>
                      <select
                        className={styles.input}
                        aria-label={t("subject")}
                        value={review.subjectId}
                        onChange={(event) => setReviews((current) => ({
                          ...current,
                          [item.localId]: {
                            ...review,
                            subjectId: event.target.value,
                            subjectMapping: event.target.value ? "matched" : review.subjectMapping,
                            confirmed: false,
                          },
                        }))}
                      >
                        <option value="">{t("selectSubject")}</option>
                        {subjects.map((subject) => <option key={subject.id} value={subject.id}>{subject.name}</option>)}
                      </select>
                      <p className={styles.note}>{subjectName}{review.yearHint ? ` · Y${review.yearHint}` : ""}</p>
                    </td>
                    <td>
                      <select
                        className={styles.input}
                        aria-label={t("materialType")}
                        value={review.resourceKind}
                        onChange={(event) => setReviews((current) => ({
                          ...current,
                          [item.localId]: {
                            ...review,
                            resourceKind: event.target.value as TutorResourceKind | "",
                            kindConfidence: event.target.value ? "high" : "",
                            confirmed: false,
                          },
                        }))}
                      >
                        {kindOptions.map((option) => <option key={option.value || "none"} value={option.value}>{option.label}</option>)}
                      </select>
                      <p className={styles.note}>{kindLabel}</p>
                    </td>
                    <td>
                      {tutorBulkReviewNeedsAttention(review) ? (
                        <p className={cn(team.status, team.statusError)}>{t("bulkImport.needsAttention")}</p>
                      ) : (
                        <p className={styles.note}>{t("bulkImport.ready")}</p>
                      )}
                      {review.subjectMapping === "unsupported" || review.subjectMapping === "unmatched" || review.subjectMapping === "missing" ? (
                        <p className={cn(team.status, team.statusError)}>{t("bulkImport.subjectFlag", { label: review.suggestedSubjectLabel || t("subjectMissing") })}</p>
                      ) : null}
                      {item.suggestion?.resourceKind.note ? <p className={styles.note}>{item.suggestion.resourceKind.note}</p> : null}
                      {item.status === "incomplete" || item.pendingPageStart ? (
                        <p className={cn(team.status, team.statusError)}>{t("bulkImport.incompleteFlag")}</p>
                      ) : null}
                    </td>
                    <td>
                      {item.originalId ? (
                        <Link href={`${basePath}/original/${item.originalId}`}>{t("bulkImport.openPreview")}</Link>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className={styles.note}>
          {t("bulkImport.approveHelp")}{" "}
          <Link href={basePath}>{t("bulkImport.approveLink")}</Link>
        </p>
        {message ? <p className={styles.note} role="status">{message}</p> : null}
      </div>

      <TutorBulkFinalizeDialog
        open={finalizeOpen}
        targets={finalizeTargets}
        reviews={reviews}
        canPublish={canPublish}
        pending={finalizing}
        error={finalizeError}
        onReviewsChange={setReviews}
        onCancel={() => {
          if (!finalizing) {
            setFinalizeOpen(false);
            setFinalizeRetryIds(null);
          }
        }}
        onConfirm={(input) => void runFinalize(input)}
      />
    </div>
  );
}
