"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { FileText, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import team from "@/components/admin/admin-team.module.css";
import styles from "@/components/admin/tutor/tutor-source.module.css";
import { AdminSelect, type AdminSelectOption } from "@/components/admin/content/admin-select";
import { ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { PublisherField } from "@/components/admin/tutor/publisher-field";
import { TutorBulkFinalizeDialog, type TutorBulkFinalizeTarget } from "@/components/admin/tutor/tutor-bulk-finalize-dialog";
import {
  abortTutorBulkCurriculumAction,
  beginTutorBulkCurriculumAction,
  completeTutorBulkCurriculumAction,
  finalizeTutorBulkImportItemsAction,
  lookupTutorBulkFilenameConflictAction,
  lookupTutorBulkPdfAction,
  resignTutorBulkCurriculumAction,
  revalidateTutorBulkImportItemAction,
  saveTutorBulkWorkspaceAction,
  stageTutorBulkPdfAction,
} from "@/lib/admin/tutor-bulk-import-actions";
import { deleteTutorDeskItemAction, extractTutorCurriculumRangeAction } from "@/lib/admin/tutor-desk-actions";
import {
  createTutorBulkImportItem,
  fileMatchesTutorBulkImportItem,
  hydrateTutorBulkImportItem,
  persistTutorBulkImport,
  readPersistedTutorBulkImport,
  runTutorBulkImportQueue,
  summarizeTutorBulkImport,
  tutorBulkImportDismissKey,
  tutorBulkImportEligibleFiles,
  tutorBulkImportExtractionAttention,
  tutorBulkImportExtractionCoverage,
  tutorBulkImportIsActive,
  tutorBulkImportIsClearable,
  tutorBulkImportNeedsFileReselect,
  tutorBulkImportPath,
  tutorBulkImportRetryEligible,
  tutorBulkImportStorageKey,
  type TutorBulkImportFailureCode,
  type TutorBulkImportItem,
  type TutorBulkImportPersistedReview,
} from "@/lib/tutor/knowledge/bulk-import.ts";
import {
  filterTutorBulkReviewItems,
  paginateTutorBulkItems,
  partitionTutorBulkWorkspace,
  tutorBulkClearableSelection,
  tutorBulkItemBadges,
  type TutorBulkStatusBadge,
  type TutorBulkWorkspaceTab,
} from "@/lib/tutor/knowledge/bulk-import-workspace.ts";
import {
  applyTutorBulkDefaultsToReview,
  emptyTutorBulkReviewFields,
  formatYearHintNote,
  retrievalLevelFromSuggestion,
  TUTOR_BULK_IMPORT_SCOPE_DEFAULTS,
  TUTOR_CLIENT_SUPPLIED_PROVENANCE,
  tutorBulkReviewCanPersistWorkspace,
  tutorBulkReviewNeedsAttention,
  type TutorBulkReviewFields,
  yearHintFromSuggestion,
} from "@/lib/tutor/knowledge/bulk-import-review.ts";
import {
  tutorBulkCanExtractRemaining,
  tutorBulkCoverageAfterRange,
  tutorBulkExtractUnsupportedReason,
  tutorBulkNextExtractRange,
} from "@/lib/tutor/knowledge/bulk-extract-remaining.ts";
import { matchTutorImportSubjectId, suggestTutorImportMetadata } from "@/lib/tutor/knowledge/import-suggest.ts";
import { TUTOR_BULK_IMPORT_CONCURRENCY, TUTOR_CURRICULUM_BUCKET, TUTOR_MAX_CURRICULUM_BYTES, TUTOR_MAX_CURRICULUM_PAGES, TUTOR_RESOURCE_KINDS, type TutorResourceKind } from "@/lib/tutor/knowledge/limits.ts";
import { tutorSubjectSearchAliases } from "@/lib/tutor/knowledge/subject-search.ts";
import { TUTOR_CURRICULUM_OPTIONS, TUTOR_LANGUAGE_OPTIONS, TUTOR_LEVEL_OPTIONS } from "@/lib/tutor/knowledge/scope-options.ts";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import { cn } from "@/utils/cn";

type SubjectOption = { id: string; name: string; isActive?: boolean };

type ReviewFields = TutorBulkReviewFields;

function mergePersistedReview(base: ReviewFields, saved: TutorBulkImportPersistedReview): ReviewFields {
  const pick = (savedValue: string, baseValue: string) => (savedValue.trim() ? savedValue : baseValue);
  const kindConfidence = saved.kindConfidence === "high" || saved.kindConfidence === "low" || saved.kindConfidence === ""
    ? saved.kindConfidence
    : base.kindConfidence;
  return {
    ...base,
    documentTitle: pick(saved.documentTitle, base.documentTitle),
    subjectId: pick(saved.subjectId, base.subjectId),
    resourceKind: pick(saved.resourceKind, base.resourceKind) as TutorResourceKind | "",
    provenanceLabel: pick(saved.provenanceLabel, base.provenanceLabel),
    provenanceNote: pick(saved.provenanceNote, base.provenanceNote),
    countryCode: pick(saved.countryCode, base.countryCode),
    curriculumCode: pick(saved.curriculumCode, base.curriculumCode),
    levelCode: pick(saved.levelCode, base.levelCode),
    languageCode: pick(saved.languageCode, base.languageCode),
    subjectMapping: (
      saved.subjectMapping === "matched"
      || saved.subjectMapping === "unsupported"
      || saved.subjectMapping === "missing"
      || saved.subjectMapping === "unmatched"
      || saved.subjectMapping === "conflict"
      || saved.subjectMapping === "not_tutor_enabled"
      || saved.subjectMapping === ""
        ? saved.subjectMapping
        : base.subjectMapping
    ),
    suggestedSubjectLabel: pick(saved.suggestedSubjectLabel, base.suggestedSubjectLabel),
    kindConfidence,
    confirmed: saved.confirmed === true,
    savedRevision: saved.savedRevision,
  };
}

function serializeReviews(reviews: Record<string, ReviewFields>): Record<string, TutorBulkImportPersistedReview> {
  const next: Record<string, TutorBulkImportPersistedReview> = {};
  for (const [localId, review] of Object.entries(reviews)) {
    next[localId] = {
      documentTitle: review.documentTitle,
      subjectId: review.subjectId,
      countryCode: review.countryCode,
      curriculumCode: review.curriculumCode,
      levelCode: review.levelCode,
      languageCode: review.languageCode,
      resourceKind: review.resourceKind,
      provenanceLabel: review.provenanceLabel,
      provenanceNote: review.provenanceNote,
      subjectMapping: review.subjectMapping,
      suggestedSubjectLabel: review.suggestedSubjectLabel,
      kindConfidence: review.kindConfidence,
      confirmed: review.confirmed,
      savedRevision: review.savedRevision,
    };
  }
  return next;
}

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

const BADGE_CLASS: Record<TutorBulkStatusBadge["tone"], string> = {
  amber: styles.badgeAmber,
  red: styles.badgeRed,
  green: styles.badgeGreen,
  muted: styles.badgeMuted,
};

function BulkSelect({
  id,
  label,
  value,
  options,
  hiddenLabel = false,
  search,
  disabled,
  allValue,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  options: AdminSelectOption[];
  hiddenLabel?: boolean;
  search?: { label: string; noMatches: string; searchFrom?: number };
  disabled?: boolean;
  allValue?: string | null;
  onChange: (value: string) => void;
}) {
  const labelId = `${id}-label`;
  return (
    <div>
      <label className={hiddenLabel ? "sr-only" : team.filterLabel} id={labelId} htmlFor={id}>{label}</label>
      <AdminSelect id={id} labelId={labelId} value={value} options={options} search={search} disabled={disabled} allValue={allValue} onChange={onChange} />
    </div>
  );
}

function withSavedOption(options: AdminSelectOption[], current: string, currentLabel: string) {
  if (current && !options.some((option) => option.value === current)) {
    return [...options, { value: current, label: currentLabel }];
  }
  return options;
}

function reviewHasUnsavedChanges(
  item: TutorBulkImportItem,
  review: ReviewFields | undefined,
  subjects: readonly SubjectOption[],
) {
  if (!review || review.confirmed) return false;
  if (review.savedRevision || item.metadataConfirmed) return true;
  const baseline = reviewFromItem(item, subjects);
  return (
    review.documentTitle !== baseline.documentTitle
    || review.subjectId !== baseline.subjectId
    || review.resourceKind !== baseline.resourceKind
    || review.countryCode !== baseline.countryCode
    || review.curriculumCode !== baseline.curriculumCode
    || review.levelCode !== baseline.levelCode
    || review.languageCode !== baseline.languageCode
    || review.provenanceLabel !== baseline.provenanceLabel
    || review.provenanceNote !== baseline.provenanceNote
  );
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

/** Fill a missing subject from filename/evidence against the current catalogue. Never clears an explicit id. */
function rematchUnsetSubject(
  row: ReviewFields,
  item: TutorBulkImportItem,
  catalogue: readonly SubjectOption[],
): ReviewFields {
  if (row.subjectId.trim()) {
    return row.subjectMapping === "matched" ? row : { ...row, subjectMapping: "matched" };
  }
  const suggestion = item.suggestion ?? suggestTutorImportMetadata(item.filename);
  const matched = matchTutorImportSubjectId(suggestion.subject, catalogue);
  return {
    ...row,
    subjectId: matched.subjectId,
    subjectMapping: matched.mapping,
    suggestedSubjectLabel: suggestion.subject.status === "missing" ? row.suggestedSubjectLabel : suggestion.subject.label ?? "",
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
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [extractingRemaining, setExtractingRemaining] = useState(false);
  const [restoreNonce, setRestoreNonce] = useState(0);
  const [attachedIds, setAttachedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [tab, setTab] = useState<TutorBulkWorkspaceTab>("queue");
  const [dismissedKeys, setDismissedKeys] = useState<string[]>([]);
  const [dismissConfirm, setDismissConfirm] = useState<{
    items: TutorBulkImportItem[];
    unsaved: boolean;
    mode: "dismiss" | "clearCompleted" | "clearSelected";
    doneMessage?: string;
  } | null>(null);
  const [reviewSearch, setReviewSearch] = useState("");
  const [reviewSubject, setReviewSubject] = useState("");
  const [reviewStatus, setReviewStatus] = useState<"all" | "ready" | "attention" | "incomplete">("all");
  const [reviewPage, setReviewPage] = useState(1);
  const [panelId, setPanelId] = useState<string | null>(null);
  const [replaceSelectedDefaults, setReplaceSelectedDefaults] = useState(false);
  const [queueFocusId, setQueueFocusId] = useState<string | null>(null);
  const tabRef = useRef(tab);
  const extractReturnTabRef = useRef<TutorBulkWorkspaceTab | null>(null);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  const panelRef = useRef<HTMLElement | null>(null);
  const panelReturnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!panelId) return;
    panelReturnFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusables = () =>
      Array.from(
        panelRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    // Defer so the portal has mounted.
    const focusTimer = window.setTimeout(() => focusables()[0]?.focus(), 0);
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        setPanelId(null);
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusables();
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => {
      window.clearTimeout(focusTimer);
      window.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
      panelReturnFocusRef.current?.focus();
      panelReturnFocusRef.current = null;
    };
  }, [panelId]);

  useEffect(() => {
    tabRef.current = tab;
  }, [tab]);

  useEffect(() => {
    let cancelled = false;
    async function restore() {
      setRestoreError(null);
      const persisted = readPersistedTutorBulkImport(window.localStorage.getItem(storageKey));
      if (!persisted) {
        if (!cancelled) setHydrated(true);
        return;
      }
      if (!cancelled) {
        setDismissedKeys(persisted.dismissedKeys);
        if (persisted.tab) setTab(persisted.tab);
        if (typeof persisted.reviewSearch === "string") setReviewSearch(persisted.reviewSearch);
        if (typeof persisted.reviewSubject === "string") setReviewSubject(persisted.reviewSubject);
        if (persisted.reviewStatus) setReviewStatus(persisted.reviewStatus);
      }
      if (!persisted.items.length) {
        if (!cancelled) setHydrated(true);
        return;
      }

      const working = persisted.items.map((row) => {
        const item = hydrateTutorBulkImportItem(row);
        item.suggestion = suggestTutorImportMetadata(item.filename);
        return item;
      });
      if (!cancelled) setItems(working);

      const toRevalidate = working.filter((item) => item.originalId || item.curriculumFileId);
      const okIds = new Set<string>();
      let revalidateFailures = 0;

      await runTutorBulkImportQueue(toRevalidate, 2, async (item) => {
        const row = persisted.items.find((candidate) => candidate.localId === item.localId);
        if (!row) {
          revalidateFailures += 1;
          return;
        }
        const checked = await revalidateTutorBulkImportItemAction({
          originalId: item.originalId,
          curriculumFileId: item.curriculumFileId,
          contentSha256: item.contentSha256,
        });
        if (cancelled) return;
        if (checked.status !== "ok") {
          revalidateFailures += 1;
          return;
        }
        okIds.add(item.localId);
        const patched = hydrateTutorBulkImportItem(row, {
          server: {
            contentSha256: checked.contentSha256,
            originalId: checked.originalId,
            curriculumFileId: checked.curriculumFileId,
            sourceId: checked.sourceId,
            pageCount: checked.pageCount,
            rangeStart: checked.rangeStart,
            rangeEnd: checked.rangeEnd,
            extractionNotes: checked.extractionNotes,
            documentStatus: checked.documentStatus,
            hasDraft: checked.hasDraft,
            hasApproved: checked.hasApproved,
            pendingUnlinked: checked.pendingUnlinked,
          },
        });
        patched.suggestion = suggestTutorImportMetadata(patched.filename);
        const index = working.findIndex((candidate) => candidate.localId === item.localId);
        if (index >= 0) working[index] = patched;
        setItems((current) => current.map((candidate) => (candidate.localId === patched.localId ? patched : candidate)));
      });

      if (cancelled) return;

      const usable = working.filter((item) => {
        if (!(item.originalId || item.curriculumFileId)) return true;
        if (okIds.has(item.localId)) return true;
        return item.status === "failed" || item.status === "queued" || item.status === "cancelled";
      });

      if (toRevalidate.length > 0 && revalidateFailures === toRevalidate.length && usable.length === 0) {
        setRestoreError(t("bulkImport.restoreFailed"));
        setItems([]);
        setReviews({});
      } else {
        if (usable.length !== working.length) setItems(usable);
        const nextReviews: Record<string, ReviewFields> = {};
        for (const item of usable) {
          let review = reviewFromItem(item, subjects);
          const saved = persisted.reviews[item.localId];
          if (saved) review = mergePersistedReview(review, saved);
          if (!review.savedRevision) review = { ...review, confirmed: false };
          nextReviews[item.localId] = review;
        }
        setReviews(nextReviews);
      }
      setHydrated(true);
    }
    void restore();
    return () => {
      cancelled = true;
    };
  }, [restoreNonce, storageKey, subjects, t]);

  useEffect(() => {
    if (!hydrated) return;
    window.localStorage.setItem(
      storageKey,
      JSON.stringify(persistTutorBulkImport(items, dismissedKeys, serializeReviews(reviews), {
        tab,
        reviewSearch,
        reviewSubject,
        reviewStatus,
      })),
    );
  }, [dismissedKeys, hydrated, items, reviewSearch, reviewStatus, reviewSubject, reviews, storageKey, tab]);

  const summary = useMemo(() => summarizeTutorBulkImport(items), [items]);
  const workspace = useMemo(() => partitionTutorBulkWorkspace(items), [items]);
  const filteredReview = useMemo(
    () => filterTutorBulkReviewItems(workspace.review, reviews, {
      search: reviewSearch,
      subjectId: reviewSubject,
      status: reviewStatus,
    }),
    [reviewSearch, reviewStatus, reviewSubject, reviews, workspace.review],
  );
  const reviewPageData = useMemo(
    () => paginateTutorBulkItems(filteredReview, reviewPage),
    [filteredReview, reviewPage],
  );
  const selectedCount = useMemo(
    () => items.reduce((count, item) => count + (selected[item.localId] ? 1 : 0), 0),
    [items, selected],
  );
  const panelItem = panelId ? items.find((item) => item.localId === panelId) ?? null : null;
  const retryTargets = useMemo(
    () => items.filter((item) => tutorBulkImportRetryEligible(item, attachedIds.has(item.localId))),
    [attachedIds, items],
  );

  const patchItem = useCallback((localId: string, patch: Partial<TutorBulkImportItem>) => {
    setItems((current) => current.map((item) => (item.localId === localId ? { ...item, ...patch } : item)));
  }, []);

  async function extractRemainingRanges(targets: TutorBulkImportItem[], options?: { fromReview?: boolean }) {
    for (const item of targets) {
      if (tutorBulkExtractUnsupportedReason(item) === "too_many_pages") {
        setMessage(t("bulkImport.extractTooManyPages", {
          filename: item.filename,
          count: item.pageCount ?? 0,
          limit: TUTOR_MAX_CURRICULUM_PAGES,
        }));
      }
    }
    const queue = targets.filter((item) => item.curriculumFileId && tutorBulkCanExtractRemaining(item));
    if (queue.length === 0) return;
    const fromReview = options?.fromReview ?? tabRef.current === "review";
    if (fromReview) {
      extractReturnTabRef.current = "review";
      setTab("queue");
      setQueueFocusId(queue[0]?.localId ?? null);
    } else {
      extractReturnTabRef.current = null;
    }
    setExtractingRemaining(true);
    setMessage(null);
    await runTutorBulkImportQueue(queue, TUTOR_BULK_IMPORT_CONCURRENCY, async (target) => {
      let item = itemsRef.current.find((row) => row.localId === target.localId) ?? target;
      if (!item.curriculumFileId || !tutorBulkCanExtractRemaining(item)) return;
      cancelledRef.current.delete(item.localId);
      patchItem(item.localId, { status: "extracting", errorCode: null, progress: 70 });
      while (!cancelledRef.current.has(item.localId)) {
        item = itemsRef.current.find((row) => row.localId === item.localId) ?? item;
        const range = tutorBulkNextExtractRange(item);
        if (!range || !item.curriculumFileId) break;
        const extracted = await extractTutorCurriculumRangeAction(
          item.curriculumFileId,
          range.start,
          range.end,
          item.sourceId,
        );
        if (cancelledRef.current.has(item.localId)) break;
        if (extracted.status === "ok") {
          const checked = await revalidateTutorBulkImportItemAction({
            originalId: extracted.originalId ?? item.originalId,
            curriculumFileId: item.curriculumFileId,
            contentSha256: item.contentSha256,
          });
          const coverage = tutorBulkCoverageAfterRange(item, range, extracted.originalId ?? item.originalId);
          const nextItem: TutorBulkImportItem = {
            ...item,
            ...coverage,
            ...(checked.status === "ok"
              ? {
                contentSha256: checked.contentSha256 ?? item.contentSha256,
                originalId: checked.originalId ?? coverage.originalId,
                curriculumFileId: checked.curriculumFileId ?? coverage.curriculumFileId,
                sourceId: checked.sourceId ?? coverage.sourceId,
                pageCount: checked.pageCount ?? item.pageCount,
              }
              : {}),
          };
          patchItem(item.localId, nextItem);
          item = nextItem;
          continue;
        }
        if (extracted.code === "duplicate") {
          const checked = await revalidateTutorBulkImportItemAction({
            originalId: item.originalId,
            curriculumFileId: item.curriculumFileId,
            contentSha256: item.contentSha256,
          });
          if (checked.status === "ok") {
            const coverage = tutorBulkCoverageAfterRange(
              {
                ...item,
                pageCount: checked.pageCount ?? item.pageCount,
                originalId: checked.originalId ?? item.originalId,
                curriculumFileId: checked.curriculumFileId ?? item.curriculumFileId,
                sourceId: checked.sourceId ?? item.sourceId,
              },
              {
                start: checked.rangeStart ?? item.extractedPageStart ?? 1,
                end: checked.rangeEnd ?? item.extractedPageEnd ?? 0,
              },
              checked.originalId ?? item.originalId,
            );
            const nextItem: TutorBulkImportItem = {
              ...item,
              ...coverage,
              contentSha256: checked.contentSha256 ?? item.contentSha256,
              pageCount: checked.pageCount ?? item.pageCount,
              extractedPageStart: checked.rangeStart ?? coverage.extractedPageStart,
              extractedPageEnd: checked.rangeEnd ?? coverage.extractedPageEnd,
            };
            patchItem(item.localId, nextItem);
            item = nextItem;
            continue;
          }
          patchItem(item.localId, {
            status: item.extractedPageEnd ? "incomplete" : "failed",
            errorCode: "duplicate",
          });
          break;
        }
        patchItem(item.localId, {
          status: item.extractedPageEnd ? "incomplete" : "failed",
          errorCode: (extracted.code as TutorBulkImportFailureCode) || "generic",
        });
        break;
      }
      if (cancelledRef.current.has(item.localId)) {
        const latest = itemsRef.current.find((row) => row.localId === item.localId) ?? item;
        patchItem(item.localId, {
          status: tutorBulkCanExtractRemaining(latest) || latest.extractedPageEnd ? "incomplete" : "cancelled",
        });
      } else {
        const latest = itemsRef.current.find((row) => row.localId === item.localId) ?? item;
        if (latest.status === "extracting") {
          patchItem(item.localId, {
            status: tutorBulkCanExtractRemaining(latest) ? "incomplete" : "staged",
            progress: 100,
          });
        }
      }
    }, {
      isCancelled: (item) => cancelledRef.current.has(item.localId),
    });
    setExtractingRemaining(false);
    if (extractReturnTabRef.current === "review" && tabRef.current === "queue") {
      setTab("review");
    }
    extractReturnTabRef.current = null;
    setQueueFocusId(null);
  }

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
    setPanelId((current) => (current === localId ? null : current));
    setAttachedIds(new Set(filesRef.current.keys()));
  }, []);

  /** Remove queue entry only. Linked sources stay in Tutor sources. */
  async function removeFromQueue(item: TutorBulkImportItem) {
    if (tutorBulkImportIsActive(item)) {
      cancelledRef.current.add(item.localId);
      setMessage(t("bulkImport.removeActiveHint"));
    }
    if (item.approved || item.sourceId) {
      requestDismissLocal([item], "dismiss", t("bulkImport.removedFromQueueKeepSource"));
      return;
    }
    if (!item.originalId) {
      removeItem(item.localId);
      setMessage(t("bulkImport.removedLocal"));
      return;
    }
    // Linked originals must not be deleted from a queue remove action.
    requestDismissLocal([item], "dismiss", t("bulkImport.removedFromQueueKeepSource"));
  }

  /** Server delete for unlinked staged originals only. */
  async function deleteStagedUpload(item: TutorBulkImportItem) {
    if (!item.originalId || item.sourceId) {
      setMessage(t("bulkImport.deleteStagedBlocked"));
      return;
    }
    if (!window.confirm(t("bulkImport.deleteStagedConfirm", { name: item.filename }))) return;
    const result = await deleteTutorDeskItemAction({ originalId: item.originalId, sourceId: null });
    if (result.status !== "ok") {
      setMessage(t(result.code === "protected" ? "bulkImport.deleteStagedProtected" : "errors.generic"));
      return;
    }
    removeItem(item.localId);
    setMessage(t("bulkImport.deleteStagedDone", { name: item.filename }));
    router.refresh();
  }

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
    setAttachedIds(new Set(filesRef.current.keys()));
    setTab("queue");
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
    setAttachedIds(new Set(filesRef.current.keys()));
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
        const resumedItem: TutorBulkImportItem = {
          ...item,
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
        };
        patchItem(item.localId, resumedItem);
        setReviews((current) => ({
          ...current,
          [item.localId]: reviewFromItem({ ...item, suggestion: completed.suggestion, contentSha256: completed.contentSha256 }, subjects),
        }));
        if (tutorBulkExtractUnsupportedReason(resumedItem) === "too_many_pages") {
          setMessage(t("bulkImport.extractTooManyPages", {
            filename: resumedItem.filename,
            count: resumedItem.pageCount ?? 0,
            limit: TUTOR_MAX_CURRICULUM_PAGES,
          }));
        } else if (completed.incomplete && completed.pendingPageStart) {
          void extractRemainingRanges([resumedItem]);
        }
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
    const completedItem: TutorBulkImportItem = {
      ...item,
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
    };
    patchItem(item.localId, completedItem);
    setReviews((current) => ({
      ...current,
      [item.localId]: reviewFromItem({ ...item, suggestion: completed.suggestion, contentSha256: completed.contentSha256 }, subjects),
    }));
    if (tutorBulkExtractUnsupportedReason(completedItem) === "too_many_pages") {
      setMessage(t("bulkImport.extractTooManyPages", {
        filename: completedItem.filename,
        count: completedItem.pageCount ?? 0,
        limit: TUTOR_MAX_CURRICULUM_PAGES,
      }));
    } else if (completed.incomplete && completed.pendingPageStart) {
      void extractRemainingRanges([completedItem]);
    }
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
      setMessage(t("duplicates.versionConflict", { filename: item.filename }));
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

    const nameConflict = await lookupTutorBulkFilenameConflictAction(file.name, contentSha256);
    if (nameConflict.status === "ok" && nameConflict.kind === "filename_conflict") {
      // Same name, different bytes: warn only. Exact-hash reuse already returned above.
      const openExisting = nameConflict.existingSourceId
        ? `${basePath}/${nameConflict.existingSourceId}`
        : nameConflict.existingOriginalId
          ? `${basePath}/original/${nameConflict.existingOriginalId}`
          : nameConflict.existingCurriculumFileId
            ? `${basePath}/curriculum/${nameConflict.existingCurriculumFileId}`
            : null;
      setMessage(
        openExisting
          ? `${t("duplicates.versionConflict", { filename: file.name })} ${t("duplicates.openExisting")}: ${openExisting}`
          : t("duplicates.versionConflict", { filename: file.name }),
      );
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

  async function applyDefaultsToSelected() {
    const selectedIds = Object.keys(selected);
    const nextReviews: Record<string, ReviewFields> = { ...reviews };
    for (const localId of selectedIds) {
      const item = items.find((row) => row.localId === localId);
      const row = nextReviews[localId] ?? blankReview();
      let applied = applyTutorBulkDefaultsToReview(row, {
        documentTitle: defaults.documentTitle,
        subjectId: defaults.subjectId,
        countryCode: defaults.countryCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.countryCode,
        curriculumCode: defaults.curriculumCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.curriculumCode,
        levelCode: defaults.levelCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.levelCode,
        languageCode: defaults.languageCode || TUTOR_BULK_IMPORT_SCOPE_DEFAULTS.languageCode,
        resourceKind: defaults.resourceKind,
        provenanceLabel: defaults.provenanceLabel || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
        provenanceNote: defaults.provenanceNote,
      }, { onlyUnset: !replaceSelectedDefaults });
      applied = applyTutorBulkDefaultsToReview(applied, TUTOR_BULK_IMPORT_SCOPE_DEFAULTS, { onlyUnset: true });
      if (item) applied = rematchUnsetSubject(applied, item, subjects);
      nextReviews[localId] = { ...applied, confirmed: false };
    }
    setReviews(nextReviews);

    let saved = 0;
    let failed = 0;
    let skipped = 0;
    for (const localId of selectedIds) {
      const item = items.find((row) => row.localId === localId);
      const review = nextReviews[localId];
      if (!item?.originalId || !review || !tutorBulkReviewCanPersistWorkspace(review)) {
        skipped += 1;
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
        provenanceNote: tutorBulkImportExtractionAttention(item) === "partial"
          ? (review.provenanceNote.trim() || t("bulkImport.incompleteNote", {
            start: item.pendingPageStart ?? ((item.extractedPageEnd ?? 0) + 1),
            end: item.pendingPageEnd ?? item.pageCount ?? item.pendingPageStart ?? 1,
            total: item.pageCount ?? 0,
          }))
          : review.provenanceNote,
        expectedRevision: review.savedRevision,
        metadataConfirmed: true,
      });
      if (result.status === "ok") {
        saved += 1;
        patchItem(item.localId, { metadataConfirmed: true });
        setReviews((current) => ({
          ...current,
          [item.localId]: {
            ...(current[item.localId] ?? review),
            ...review,
            savedRevision: result.contentSha256,
            kindConfidence: "high",
            confirmed: !tutorBulkReviewNeedsAttention({
              ...review,
              kindConfidence: "high",
              provenanceLabel: review.provenanceLabel.trim() || TUTOR_CLIENT_SUPPLIED_PROVENANCE,
            }),
          },
        }));
      } else failed += 1;
    }
    setMessage(t("bulkImport.saveSummary", { saved, failed: failed + skipped }));
    router.refresh();
  }

  const reviewableItems = useMemo(
    () => items.filter((item) => !item.approved && item.originalId && (item.status === "staged" || item.status === "incomplete" || item.status === "duplicate")),
    [items],
  );

  const finalizeTargets: TutorBulkFinalizeTarget[] = useMemo(() => {
    const ids = finalizeRetryIds ?? Object.keys(selected);
    return reviewableItems
      .filter((item) => ids.includes(item.localId) && item.originalId)
      .map((item) => {
        const attention = tutorBulkImportExtractionAttention(item);
        const pendingNote = attention === "partial"
          ? t("bulkImport.incompleteNote", {
            start: item.pendingPageStart ?? ((item.extractedPageEnd ?? 0) + 1),
            end: item.pendingPageEnd ?? item.pageCount ?? item.pendingPageStart ?? 1,
            total: item.pageCount ?? 0,
          })
          : attention === "unverified"
            ? t("bulkImport.coverageUnverified")
            : "";
        return {
          localId: item.localId,
          filename: item.filename,
          originalId: item.originalId!,
          incomplete: attention != null,
          pendingNote,
        };
      });
  }, [finalizeRetryIds, selected, reviewableItems, t]);

  async function runFinalize(input: { approve: boolean; reviewed: boolean }) {
    if (finalizing || finalizeTargets.length === 0) return;
    if (input.approve && !input.reviewed) return;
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
      reviewedAcknowledgement: input.approve ? input.reviewed : true,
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
        if (row.alreadyLinked && row.metadataHint === "apply_on_existing_source" && !row.approved) {
          reasons.push(t("bulkImport.linkedResumeHint", {
            title: reviews[row.localId]?.documentTitle || row.localId,
          }));
        }
        patchItem(row.localId, {
          metadataConfirmed: true,
          sourceId: row.sourceId,
          ...(row.approved ? { approved: true } : {}),
        });
        setReviews((current) => ({
          ...current,
          [row.localId]: {
            ...(current[row.localId] ?? blankReview()),
            savedRevision: row.contentSha256,
            sourceId: row.sourceId,
            versionId: row.versionId,
            kindConfidence: "high",
            confirmed: true,
          },
        }));
        continue;
      }
      failedIds.push(row.localId);
      const target = finalizeTargets.find((entry) => entry.localId === row.localId);
      const title = reviews[row.localId]?.documentTitle || target?.filename || row.localId;
      const stageLabel = row.stage === "approve"
        ? t("bulkImport.finalizeStageApprove")
        : row.stage === "promote" || row.stage === "sibling"
          ? t("bulkImport.finalizeStageSave")
          : row.stage === "partial"
            ? t("bulkImport.finalizeStagePartial")
            : t("bulkImport.finalizeStageValidate");
      reasons.push(
        t("bulkImport.finalizeItemFailed", {
          title,
          stage: stageLabel,
          code: row.code,
          diagnostic: row.diagnostic ?? `${row.stage}:${row.code}:${row.originalId}`,
        }),
      );
    }
    if (failedIds.length > 0) {
      setFinalizeRetryIds(failedIds);
      setSelected(Object.fromEntries(failedIds.map((id) => [id, true as const])));
      const detail = reasons.slice(0, 3).join(" ");
      setFinalizeError(`${t("bulkImport.finalizePartial", { saved: saved + approved, failed: failedIds.length })} ${detail}`);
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

  function updateReview(localId: string, patch: Partial<ReviewFields>) {
    setReviews((current) => {
      const review = current[localId] ?? blankReview();
      const next: ReviewFields = {
        ...review,
        ...patch,
        confirmed: false,
      };
      if ("resourceKind" in patch) {
        next.kindConfidence = patch.resourceKind ? "high" : "";
      }
      return {
        ...current,
        [localId]: next,
      };
    });
  }

  function selectThisPage(checked: boolean) {
    const pageIds = reviewPageData.slice.map((item) => item.localId);
    setSelected((current) => {
      const next = { ...current };
      for (const localId of pageIds) {
        if (checked) next[localId] = true;
        else delete next[localId];
      }
      return next;
    });
  }

  function requestDismissLocal(
    candidates: readonly TutorBulkImportItem[],
    mode: "dismiss" | "clearCompleted" | "clearSelected",
    doneMessage?: string,
  ) {
    const skippedActive = candidates.filter((item) => tutorBulkImportIsActive(item));
    const clearable = candidates.filter((item) => tutorBulkImportIsClearable(item));
    if (clearable.length === 0) {
      setMessage(skippedActive.length > 0 ? t("bulkImport.clearProtected") : t("bulkImport.clearNone"));
      return;
    }
    const unsaved = clearable.some((item) => reviewHasUnsavedChanges(item, reviews[item.localId], subjects));
    setDismissConfirm({ items: clearable, unsaved, mode, doneMessage });
  }

  function confirmDismissLocal() {
    if (!dismissConfirm) return;
    const clearable = dismissConfirm.items;
    const doneMessage = dismissConfirm.doneMessage
      ?? t("bulkImport.clearedLocal", { count: clearable.length });
    const keys = clearable.map((item) => tutorBulkImportDismissKey(item));
    const ids = new Set(clearable.map((item) => item.localId));
    setDismissedKeys((current) => [...new Set([...current, ...keys])]);
    setItems((current) => current.filter((item) => !ids.has(item.localId)));
    setReviews((current) => {
      const next = { ...current };
      for (const localId of ids) delete next[localId];
      return next;
    });
    setSelected((current) => {
      const next = { ...current };
      for (const localId of ids) delete next[localId];
      return next;
    });
    setPanelId((current) => (current && ids.has(current) ? null : current));
    setDismissConfirm(null);
    setMessage(doneMessage);
  }

  async function saveMetadata(targets: TutorBulkImportItem[]) {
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
        provenanceNote: tutorBulkImportExtractionAttention(item) === "partial"
          ? (review.provenanceNote.trim() || t("bulkImport.incompleteNote", {
            start: item.pendingPageStart ?? ((item.extractedPageEnd ?? 0) + 1),
            end: item.pendingPageEnd ?? item.pageCount ?? item.pendingPageStart ?? 1,
            total: item.pageCount ?? 0,
          }))
          : review.provenanceNote,
        expectedRevision: review.savedRevision,
        metadataConfirmed: true,
      });
      if (result.status === "ok") {
        saved += 1;
        patchItem(item.localId, { metadataConfirmed: true });
        setReviews((current) => ({
          ...current,
          [item.localId]: {
            ...review,
            savedRevision: result.contentSha256,
            kindConfidence: "high",
            confirmed: true,
          },
        }));
      } else failed += 1;
    }
    setMessage(t("bulkImport.saveSummary", { saved, failed }));
    router.refresh();
  }

  function saveSelectedMetadata() {
    return saveMetadata(items.filter((item) => selected[item.localId] && item.originalId));
  }

  function openSelectedEditor() {
    const preferred = workspace.review.find((item) => selected[item.localId])
      ?? items.find((item) => selected[item.localId]);
    if (preferred) setPanelId(preferred.localId);
  }

  function openFinalize() {
    setFinalizeRetryIds(null);
    setFinalizeError(null);
    setFinalizeOpen(true);
  }

  const kindOptions: AdminSelectOption[] = [
    { value: "", label: t("selectKind") },
    ...TUTOR_RESOURCE_KINDS.map((kind) => ({
      value: kind,
      label: t(`kind.${kind === "syllabus_objective" ? "syllabus" : kind === "teaching_explanation" ? "teaching" : kind}`),
    })),
  ];
  const subjectSearch = { label: t("searchSubjects"), noMatches: t("noSubjectMatches"), searchFrom: 0 };
  const subjectOptions: AdminSelectOption[] = [
    { value: "", label: t("selectSubject") },
    ...subjects.map((subject) => ({
      value: subject.id,
      label: subject.name,
      tag: subject.isActive === false ? t("subjectInactive") : undefined,
      aliases: tutorSubjectSearchAliases(subject.name),
    })),
  ];
  const filterSubjectOptions: AdminSelectOption[] = [
    { value: "", label: t("bulkImport.allSubjects") },
    ...subjectOptions.slice(1),
  ];
  const statusOptions: AdminSelectOption[] = [
    { value: "all", label: t("bulkImport.statusAll") },
    { value: "ready", label: t("bulkImport.statusReady") },
    { value: "attention", label: t("bulkImport.statusAttention") },
    { value: "incomplete", label: t("bulkImport.statusIncomplete") },
  ];
  const languageOptions: AdminSelectOption[] = TUTOR_LANGUAGE_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));
  const countryOptions: AdminSelectOption[] = [
    { value: "", label: t("selectCountry") },
    { value: "GH", label: "Ghana" },
  ];
  const curriculumOptions: AdminSelectOption[] = [
    { value: "", label: t("selectCurriculum") },
    { value: "wassce", label: t("curricula.wassce") },
  ];
  const levelOptions: AdminSelectOption[] = [
    { value: "", label: t("selectLevel") },
    { value: "shs", label: t("levels.shs") },
  ];

  const pageIds = reviewPageData.slice.map((item) => item.localId);
  const pageAllSelected = pageIds.length > 0 && pageIds.every((localId) => selected[localId]);
  const panelReview = panelItem ? (reviews[panelItem.localId] ?? blankReview()) : null;
  const savedCurriculum = TUTOR_CURRICULUM_OPTIONS.find((option) => option.value === panelReview?.curriculumCode);
  const savedLevel = TUTOR_LEVEL_OPTIONS.find((option) => option.value === panelReview?.levelCode);
  const savedLanguage = TUTOR_LANGUAGE_OPTIONS.find((option) => option.value === panelReview?.languageCode);
  const completedClearable = workspace.completed.filter((item) => tutorBulkImportIsClearable(item));
  const selectedFinished = tutorBulkClearableSelection(workspace.completed, selected);
  const selectedExtractable = items.filter((item) => selected[item.localId] && tutorBulkCanExtractRemaining(item));
  const extractingProgressItem = items.find((item) => item.status === "extracting" && tutorBulkImportExtractionCoverage(item).phase === "partial")
    ?? items.find((item) => item.status === "extracting");

  function coverageCell(item: TutorBulkImportItem) {
    const coverage = tutorBulkImportExtractionCoverage(item);
    if (coverage.phase === "unverified") {
      return <span>{t("bulkImport.coverageUnverified")}</span>;
    }
    if (coverage.phase === "partial" && (coverage.remainingPages ?? 0) > 0) {
      const extracted = coverage.extractedPages ?? 0;
      const total = coverage.totalPages ?? 0;
      return (
        <div className={styles.progressStack}>
          <span>{t("bulkImport.coverageUploaded", { extracted, total })}</span>
          <span>
            {t("bulkImport.coverageRemaining", {
              remaining: coverage.remainingPages ?? 0,
              start: coverage.nextStart ?? extracted + 1,
              end: coverage.nextEnd ?? total,
            })}
          </span>
        </div>
      );
    }
    if (coverage.phase === "complete") {
      if (coverage.extractedPages && coverage.totalPages) {
        return <span>{t("bulkImport.coverageUploaded", { extracted: coverage.extractedPages, total: coverage.totalPages })}</span>;
      }
      return <span>{t("bulkImport.coverageComplete")}</span>;
    }
    if (item.status === "extracting") {
      return (
        <span>
          {t("bulkImport.extractingProgress", {
            extracted: item.extractedPageEnd ?? 0,
            total: item.pageCount ?? 0,
          })}
        </span>
      );
    }
    if (coverage.uploadProgress > 0 && coverage.uploadProgress < 100) {
      return <span>{t("bulkImport.coverageUpload", { progress: coverage.uploadProgress })}</span>;
    }
    return <span aria-hidden="true">—</span>;
  }

  function statusText(item: TutorBulkImportItem) {
    // Completed/approved rows must not keep the staging label beside the Approved flag.
    if (item.approved) return t("bulkImport.badges.approved");
    const coverage = tutorBulkImportExtractionCoverage(item);
    if (item.status === "incomplete" && coverage.phase === "complete") return t("bulkImport.coverageComplete");
    if (coverage.phase === "unverified") return t("bulkImport.badges.unverified");
    return t(`bulkImport.status.${item.status}`);
  }

  /** Complete coverage renders alone. Remaining extraction is only attached to a partial range. */
  function followUpBlock(item: TutorBulkImportItem) {
    const coverage = tutorBulkImportExtractionCoverage(item);
    if (coverage.phase !== "partial" && coverage.phase !== "unverified") return null;
    const canExtract = coverage.phase === "partial" && tutorBulkCanExtractRemaining(item);
    return (
      <div className={styles.progressStack}>
        {coverageCell(item)}
        {canExtract ? (
          <Button
            type="button"
            variant="secondary"
            pending={extractingRemaining && item.status === "extracting"}
            pendingLabel={t("extracting")}
            disabled={extractingRemaining && item.status === "extracting"}
            onClick={() => void extractRemainingRanges([item], { fromReview: tabRef.current === "review" })}
          >
            {t("bulkImport.extractRemaining")}
          </Button>
        ) : null}
      </div>
    );
  }

  function unmatchedNote(review: ReviewFields) {
    if (review.subjectId || review.subjectMapping !== "unmatched" || !review.suggestedSubjectLabel) return null;
    return <p className={styles.fieldError}>{t("bulkImport.subjectUnmatched", { label: review.suggestedSubjectLabel })}</p>;
  }

  function badgeList(item: TutorBulkImportItem, review: ReviewFields | undefined) {
    return (
      <div className={styles.badgeRow}>
        {tutorBulkItemBadges(item, review).map((badge) => (
          <span key={badge.key} className={cn(styles.badge, BADGE_CLASS[badge.tone])}>
            {badge.key === "pages_remaining"
              ? t("bulkImport.badges.pages_remaining", { count: badge.remaining ?? 0 })
              : badge.key === "extraction_incomplete"
                ? t("bulkImport.badges.extraction_incomplete")
                : t(`bulkImport.badges.${badge.key}`)}
          </span>
        ))}
      </div>
    );
  }

  function toggleRow(localId: string, checked: boolean) {
    setSelected((current) => {
      const next = { ...current };
      if (checked) next[localId] = true;
      else delete next[localId];
      return next;
    });
  }

  const readyOnPage = useMemo(
    () => reviewPageData.slice.filter((item) => {
      const review = reviews[item.localId];
      return Boolean(review && !tutorBulkReviewNeedsAttention(review) && !tutorBulkImportExtractionAttention(item));
    }),
    [reviewPageData.slice, reviews],
  );

  function selectReadyOnPage() {
    setSelected((current) => {
      const next = { ...current };
      for (const item of readyOnPage) next[item.localId] = true;
      return next;
    });
  }

  function reviewApproveReady() {
    setSelected(Object.fromEntries(readyOnPage.map((item) => [item.localId, true as const])));
    openFinalize();
  }

  function duplicateReuseNote(item: TutorBulkImportItem) {
    if (!(item.identicalReuse || item.status === "duplicate")) return null;
    const canResume = tutorBulkCanExtractRemaining(item);
    const openHref = item.sourceId
      ? `${basePath}/${item.sourceId}`
      : item.originalId
        ? `${basePath}/original/${item.originalId}`
        : item.curriculumFileId
          ? `${basePath}/curriculum/${item.curriculumFileId}`
          : null;
    return (
      <div className={styles.duplicateNote}>
        <p className={styles.note}>{t("duplicates.alreadyInSources")}</p>
        <div className={styles.actions}>
          {openHref ? <Link href={openHref}>{t("duplicates.openExisting")}</Link> : null}
          {item.originalId ? <Link href={`${basePath}/original/${item.originalId}`}>{t("duplicates.reviewDraft")}</Link> : null}
          {canResume ? (
            <button
              type="button"
              className={styles.linkButton}
              onClick={() => void extractRemainingRanges([item], { fromReview: tabRef.current === "review" })}
            >
              {t("duplicates.resumeExtraction")}
            </button>
          ) : null}
        </div>
      </div>
    );
  }

  const queueEmptyLabel = workspace.queue.length === 0 && summary.staged + summary.incomplete + summary.failed > 0
    ? t("bulkImport.queueEmptyWithDrafts")
    : t("bulkImport.empty");

  return (
    <div
      className={styles.page}
      onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragOver(false);
        if (event.dataTransfer.files?.length) enqueue(event.dataTransfer.files);
      }}
    >
      <header className={styles.head}>
        <h1 className={styles.title}>{t("bulkImport.title")}</h1>
        <div className={styles.actions}>
          <Button type="button" variant="brand" onClick={() => inputRef.current?.click()}>{t("bulkImport.addPdfs")}</Button>
          <Button href={basePath} variant="secondary">{t("bulkImport.viewSources")}</Button>
        </div>
      </header>
      <input
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        aria-label={t("bulkImport.addPdfs")}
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
      {!hydrated ? (
        <div className={styles.card}>
          <p className={styles.note} role="status">{t("bulkImport.loadingSaved")}</p>
        </div>
      ) : null}
      {hydrated && restoreError && items.length === 0 ? (
        <div className={styles.card}>
          <p className={cn(team.status, team.statusError)} role="alert">{restoreError}</p>
          <div className={styles.actions}>
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setHydrated(false);
                setRestoreError(null);
                setRestoreNonce((value) => value + 1);
              }}
            >
              {t("bulkImport.retryRestore")}
            </Button>
          </div>
        </div>
      ) : null}
      {hydrated ? (
      <>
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
        <div className={styles.card}>
          <p className={styles.note}>{t("bulkImport.batchDefaultsHelp")}</p>
          <div className={styles.actions}>
            <label className={styles.check}>
              <input
                type="radio"
                name="tutor-bulk-default-mode"
                checked={!replaceSelectedDefaults}
                onChange={() => setReplaceSelectedDefaults(false)}
              />
              {t("bulkImport.fillMissing")}
            </label>
            <label className={styles.check}>
              <input
                type="radio"
                name="tutor-bulk-default-mode"
                checked={replaceSelectedDefaults}
                onChange={() => setReplaceSelectedDefaults(true)}
              />
              {t("bulkImport.replaceSelected")}
            </label>
          </div>
          <p className={styles.note}>
            {replaceSelectedDefaults ? t("bulkImport.replaceSelectedHelp") : t("bulkImport.fillMissingHelp")}
          </p>
          <p className={styles.note}>{t("bulkImport.scopeFixedHelp")}</p>
          <div className={styles.defaultFields}>
            <label className={team.filterLabel}>{t("bulkImport.sharedDefaults")}
              <input className={styles.input} value={defaults.documentTitle} placeholder={t("documentTitle")} onChange={(event) => setDefaults((current) => ({ ...current, documentTitle: event.target.value }))} />
            </label>
            <BulkSelect
              id="bulk-default-subject"
              label={t("subject")}
              value={defaults.subjectId}
              options={subjectOptions}
              search={subjectSearch}
              onChange={(subjectId) => setDefaults((current) => ({ ...current, subjectId }))}
            />
            <div>
              <span className={team.filterLabel}>{t("country")}</span>
              <p className={styles.fixedScopeValue}>Ghana</p>
            </div>
            <div>
              <span className={team.filterLabel}>{t("curriculum")}</span>
              <p className={styles.fixedScopeValue}>{t("curricula.wassce")}</p>
            </div>
            <div>
              <span className={team.filterLabel}>{t("level")}</span>
              <p className={styles.fixedScopeValue}>{t("levels.shs")}</p>
            </div>
            <BulkSelect
              id="bulk-default-language"
              label={t("language")}
              value={defaults.languageCode}
              options={withSavedOption(languageOptions, defaults.languageCode, defaults.languageCode)}
              allValue={null}
              onChange={(languageCode) => setDefaults((current) => ({ ...current, languageCode }))}
            />
            <BulkSelect
              id="bulk-default-kind"
              label={t("materialType")}
              value={defaults.resourceKind}
              options={kindOptions}
              onChange={(resourceKind) => setDefaults((current) => ({ ...current, resourceKind: resourceKind as TutorResourceKind | "" }))}
            />
            <PublisherField
              id="bulk-default-publisher"
              label={t("publisher")}
              value={defaults.provenanceLabel}
              placeholder={TUTOR_CLIENT_SUPPLIED_PROVENANCE}
              requiredMark={null}
              onChange={(provenanceLabel) => setDefaults((current) => ({ ...current, provenanceLabel }))}
            />
          </div>
          <div className={styles.actions}>
            <Button type="button" variant="secondary" disabled={selectedCount === 0} onClick={applyDefaultsToSelected}>{t("bulkImport.applyDefaults")}</Button>
          </div>
        </div>
      ) : null}

      <div className={styles.workspaceTabs} role="tablist" aria-label={t("bulkImport.title")}>
        {(["queue", "review", "completed"] as const).map((id) => (
          <button
            key={id}
            type="button"
            role="tab"
            id={`bulk-tab-${id}`}
            aria-selected={tab === id}
            aria-controls={`bulk-panel-${id}`}
            className={cn(styles.workspaceTab, tab === id && styles.workspaceTabActive)}
            onClick={() => setTab(id)}
          >
            {t(`bulkImport.tabs.${id}`)}
            <span className={styles.tabCount}>{workspace[id].length}</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id="bulk-panel-queue" aria-labelledby="bulk-tab-queue" hidden={tab !== "queue"}>
        <div className={cn(styles.card, styles.drop, dragOver && styles.dropActive)}>
          <p className={styles.note}>{t("bulkImport.dropHelp")}</p>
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
              <Button type="button" variant="secondary" disabled={running || retryTargets.length === 0} onClick={() => void startQueue(retryTargets)}>
                {t("bulkImport.retryFailed")}
              </Button>
              <Button
                type="button"
                variant="secondary"
                disabled={extractingRemaining || items.filter((item) => tutorBulkCanExtractRemaining(item)).length === 0}
                onClick={() => void extractRemainingRanges(items.filter((item) => tutorBulkCanExtractRemaining(item)))}
              >
                {t("bulkImport.extractRemaining")}
              </Button>
              <Button type="button" variant="secondary" disabled={running || extractingRemaining || summary.active + summary.queued === 0} onClick={cancelPending}>
                {t("bulkImport.cancelPending")}
              </Button>
            </div>
          </div>
          <p className={styles.note}>{t("bulkImport.extractMustStayOpen")}</p>
          {extractingRemaining && extractingProgressItem ? (
            <p className={styles.note} role="status">
              {t("bulkImport.extractingProgress", {
                extracted: extractingProgressItem.extractedPageEnd ?? 0,
                total: extractingProgressItem.pageCount ?? 0,
              })}
            </p>
          ) : null}
          <div className={styles.tableWrap}>
            <table className={`${styles.dataTable} ${styles.queueTable}`}>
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
                {workspace.queue.length === 0 ? (
                  <tr><td colSpan={6}>{queueEmptyLabel}</td></tr>
                ) : workspace.queue.map((item) => {
                  const needsReselect = tutorBulkImportNeedsFileReselect(item, attachedIds.has(item.localId));
                  const canExtract = tutorBulkCanExtractRemaining(item);
                  return (
                    <tr key={item.localId} className={queueFocusId === item.localId ? styles.queueRowFocus : undefined}>
                      <td>
                        <div className={styles.fileMeta}>
                          <span className={styles.icon} data-kind="staged"><FileText aria-hidden="true" size={16} /></span>
                          <strong className={styles.fileName}>{item.filename}</strong>
                        </div>
                        {duplicateReuseNote(item)}
                        {item.status === "failed" && item.errorCode === "invalid" && !item.identicalReuse ? (
                          <p className={cn(team.status, team.statusError)}>{t("duplicates.versionConflict", { filename: item.filename })}</p>
                        ) : null}
                        {item.errorCode && !(item.status === "failed" && item.errorCode === "invalid" && !item.identicalReuse) ? (
                          <p className={cn(team.status, team.statusError)}>{t(errorKey(item.errorCode))}</p>
                        ) : null}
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
                      </td>
                      <td>{formatSize(item.byteSize)}</td>
                      <td>{item.pageCount ?? "—"}</td>
                      <td>{coverageCell(item)}</td>
                      <td>{statusText(item)}</td>
                      <td>
                        {canExtract ? (
                          <Button
                            type="button"
                            variant="secondary"
                            pending={extractingRemaining && item.status === "extracting"}
                            pendingLabel={t("extracting")}
                            onClick={() => void extractRemainingRanges([item])}
                          >
                            {t("bulkImport.extractRemaining")}
                          </Button>
                        ) : item.originalId ? (
                          <Link href={`${basePath}/original/${item.originalId}`}>{t("open")}</Link>
                        ) : tutorBulkImportIsActive(item) ? null : (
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
      </div>

      <div role="tabpanel" id="bulk-panel-review" aria-labelledby="bulk-tab-review" hidden={tab !== "review"}>
        <div className={styles.card}>
          <h2 className={styles.title}>{t("bulkImport.reviewTitle")}</h2>
          <p className={styles.note}>{t("bulkImport.reviewHelp")}</p>
          <div className={styles.reviewFilters}>
            <label className={team.filterLabel}>{t("bulkImport.searchDrafts")}
              <input
                className={styles.input}
                value={reviewSearch}
                placeholder={t("bulkImport.searchPlaceholder")}
                onChange={(event) => {
                  setReviewSearch(event.target.value);
                  setReviewPage(1);
                }}
              />
            </label>
            <BulkSelect
              id="bulk-filter-subject"
              label={t("bulkImport.filterSubject")}
              value={reviewSubject}
              options={filterSubjectOptions}
              search={subjectSearch}
              onChange={(subjectId) => {
                setReviewSubject(subjectId);
                setReviewPage(1);
              }}
            />
            <BulkSelect
              id="bulk-filter-status"
              label={t("bulkImport.filterStatus")}
              value={reviewStatus}
              options={statusOptions}
              allValue="all"
              onChange={(status) => {
                setReviewStatus(status as "all" | "ready" | "attention" | "incomplete");
                setReviewPage(1);
              }}
            />
          </div>
          <p className={styles.note}>{t("bulkImport.reviewScope")}</p>
          <div className={styles.reviewActions}>
            <span>{t("bulkImport.selectedCount", { count: selectedCount })}</span>
            <Button type="button" variant="secondary" disabled={readyOnPage.length === 0} onClick={selectReadyOnPage}>
              {t("bulkImport.selectReadyOnPage", { count: readyOnPage.length })}
            </Button>
            <Button type="button" variant="secondary" disabled={readyOnPage.length === 0} onClick={reviewApproveReady}>
              {t("bulkImport.reviewApproveReady", { count: readyOnPage.length })}
            </Button>
            <Button type="button" variant="brand" disabled={selectedCount === 0} onClick={openFinalize}>
              {t("bulkImport.approveSelectedCount", { count: selectedCount })}
            </Button>
            {selectedCount > 0 ? (
              <>
                <Button type="button" variant="secondary" onClick={openSelectedEditor}>{t("bulkImport.editSelected")}</Button>
                <Button type="button" variant="secondary" onClick={() => void saveSelectedMetadata()}>{t("bulkImport.saveMetadata")}</Button>
                {selectedExtractable.length > 0 ? (
                  <Button
                    type="button"
                    variant="secondary"
                    pending={extractingRemaining}
                    pendingLabel={t("extracting")}
                    onClick={() => void extractRemainingRanges(selectedExtractable, { fromReview: true })}
                  >
                    {t("bulkImport.extractRemainingSelected")}
                  </Button>
                ) : null}
                <Button type="button" variant="secondary" onClick={() => setSelected({})}>{t("bulkImport.clearSelection")}</Button>
              </>
            ) : null}
          </div>
          {workspace.review.length === 0 ? (
            <p className={styles.note}>{t("bulkImport.reviewNone")}</p>
          ) : reviewPageData.total === 0 ? (
            <p className={styles.note}>{t("bulkImport.reviewEmpty")}</p>
          ) : (
            <>
              <div className={cn(styles.tableWrap, styles.reviewDesktop)}>
                <table className={`${styles.dataTable} ${styles.reviewTable}`}>
                  <thead>
                    <tr>
                      <th scope="col">
                        <input
                          type="checkbox"
                          aria-label={t("bulkImport.selectThisPage")}
                          checked={pageAllSelected}
                          onChange={(event) => selectThisPage(event.target.checked)}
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
                    {reviewPageData.slice.map((item) => {
                      const review = reviews[item.localId] ?? blankReview();
                      return (
                        <tr key={`review-${item.localId}`}>
                          <td>
                            <input
                              type="checkbox"
                              checked={Boolean(selected[item.localId])}
                              aria-label={t("bulk.selectRow", { title: item.filename })}
                              onChange={(event) => toggleRow(item.localId, event.target.checked)}
                            />
                          </td>
                          <td>
                            <input
                              className={styles.input}
                              aria-label={t("documentTitle")}
                              value={review.documentTitle}
                              onChange={(event) => updateReview(item.localId, { documentTitle: event.target.value })}
                            />
                            <span className={styles.fileSub} title={item.filename}>{item.filename}</span>
                            {duplicateReuseNote(item)}
                            {followUpBlock(item)}
                          </td>
                          <td>
                            <BulkSelect
                              id={`bulk-row-subject-${item.localId}`}
                              label={t("subject")}
                              hiddenLabel
                              value={review.subjectId}
                              options={subjectOptions}
                              search={subjectSearch}
                              onChange={(subjectId) => updateReview(item.localId, {
                                subjectId,
                                subjectMapping: subjectId ? "matched" : "",
                              })}
                            />
                            {unmatchedNote(review)}
                          </td>
                          <td>
                            <BulkSelect
                              id={`bulk-row-kind-${item.localId}`}
                              label={t("materialType")}
                              hiddenLabel
                              value={review.resourceKind}
                              options={kindOptions}
                              onChange={(resourceKind) => updateReview(item.localId, {
                                resourceKind: resourceKind as TutorResourceKind | "",
                                kindConfidence: resourceKind ? "high" : "",
                              })}
                            />
                          </td>
                          <td>{badgeList(item, review)}</td>
                          <td>
                            <div className={styles.actions}>
                              <button type="button" className={styles.linkButton} onClick={() => setPanelId(item.localId)}>
                                {t("bulkImport.details")}
                              </button>
                              {item.sourceId ? (
                                <Link href={`${basePath}/${item.sourceId}`}>{t("open")}</Link>
                              ) : item.originalId ? (
                                <Link href={`${basePath}/original/${item.originalId}`}>{t("open")}</Link>
                              ) : null}
                              {item.status === "failed" ? (
                                <button
                                  type="button"
                                  className={styles.linkButton}
                                  onClick={() => void startQueue([item])}
                                >
                                  {t("bulkImport.retryFailed")}
                                </button>
                              ) : null}
                              <button type="button" className={styles.linkButton} onClick={() => void removeFromQueue(item)}>
                                {t("bulkImport.removeFromQueue")}
                              </button>
                              {item.originalId && !item.sourceId && !item.approved ? (
                                <button type="button" className={styles.linkButton} onClick={() => void deleteStagedUpload(item)}>
                                  {t("bulkImport.deleteStaged")}
                                </button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className={styles.reviewCardList}>
                {reviewPageData.slice.map((item) => {
                  const review = reviews[item.localId] ?? blankReview();
                  return (
                    <article key={`card-${item.localId}`} className={styles.reviewCard}>
                      <label className={styles.check}>
                        <input
                          type="checkbox"
                          checked={Boolean(selected[item.localId])}
                          aria-label={t("bulk.selectRow", { title: item.filename })}
                          onChange={(event) => toggleRow(item.localId, event.target.checked)}
                        />
                        <input
                          className={styles.input}
                          aria-label={t("documentTitle")}
                          value={review.documentTitle}
                          onChange={(event) => updateReview(item.localId, { documentTitle: event.target.value })}
                        />
                      </label>
                      <span className={styles.fileSub} title={item.filename}>{item.filename}</span>
                      {duplicateReuseNote(item)}
                      {followUpBlock(item)}
                      <BulkSelect
                        id={`bulk-card-subject-${item.localId}`}
                        label={t("subject")}
                        value={review.subjectId}
                        options={subjectOptions}
                        search={subjectSearch}
                        onChange={(subjectId) => updateReview(item.localId, {
                          subjectId,
                          subjectMapping: subjectId ? "matched" : "",
                        })}
                      />
                      {unmatchedNote(review)}
                      <BulkSelect
                        id={`bulk-card-kind-${item.localId}`}
                        label={t("materialType")}
                        value={review.resourceKind}
                        options={kindOptions}
                        onChange={(resourceKind) => updateReview(item.localId, {
                          resourceKind: resourceKind as TutorResourceKind | "",
                          kindConfidence: resourceKind ? "high" : "",
                        })}
                      />
                      {badgeList(item, review)}
                      <div className={styles.actions}>
                        <button type="button" className={styles.linkButton} onClick={() => setPanelId(item.localId)}>
                          {t("bulkImport.details")}
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
              {reviewPageData.pageCount > 1 ? (
                <nav className={styles.paginationBar} aria-label={t("bulkImport.paginationNav")}>
                  <span>{t("bulkImport.pageStatus", { page: reviewPageData.page, pageCount: reviewPageData.pageCount })}</span>
                  <div className={styles.actions}>
                    <Button type="button" variant="secondary" disabled={reviewPageData.page <= 1} onClick={() => setReviewPage(reviewPageData.page - 1)}>
                      {t("bulkImport.previousPage")}
                    </Button>
                    <Button type="button" variant="secondary" disabled={reviewPageData.page >= reviewPageData.pageCount} onClick={() => setReviewPage(reviewPageData.page + 1)}>
                      {t("bulkImport.nextPage")}
                    </Button>
                  </div>
                </nav>
              ) : null}
            </>
          )}
          <p className={styles.note}>
            {t("bulkImport.approveHelp")}{" "}
            <Link href={basePath}>{t("bulkImport.approveLink")}</Link>
          </p>
        </div>
      </div>

      <div role="tabpanel" id="bulk-panel-completed" aria-labelledby="bulk-tab-completed" hidden={tab !== "completed"}>
        <div className={styles.card}>
          <h2 className={styles.title}>{t("bulkImport.tabs.completed")}</h2>
          <p className={styles.note}>{t("bulkImport.completedHelp")}</p>
          <div className={styles.actions}>
            <Button type="button" variant="secondary" disabled={completedClearable.length === 0} onClick={() => requestDismissLocal(completedClearable, "clearCompleted")}>
              {t("bulkImport.clearCompleted")}
            </Button>
            <Button type="button" variant="secondary" disabled={selectedFinished.length === 0} onClick={() => requestDismissLocal(selectedFinished, "clearSelected")}>
              {t("bulkImport.clearSelectedFinished")}
            </Button>
          </div>
          {workspace.completed.length === 0 ? (
            <p className={styles.note}>{t("bulkImport.completedEmpty")}</p>
          ) : (
            <div className={styles.tableWrap}>
              <table className={styles.dataTable}>
                <thead>
                  <tr>
                    <th scope="col">{t("bulk.columnSelect")}</th>
                    <th scope="col">{t("bulkImport.columns.file")}</th>
                    <th scope="col">{t("bulkImport.columns.status")}</th>
                    <th scope="col">{t("bulkImport.columns.flags")}</th>
                    <th scope="col">{t("bulkImport.columns.open")}</th>
                  </tr>
                </thead>
                <tbody>
                  {workspace.completed.map((item) => {
                    const review = reviews[item.localId];
                    const clearable = tutorBulkImportIsClearable(item);
                    return (
                      <tr key={`done-${item.localId}`}>
                        <td>
                          <input
                            type="checkbox"
                            checked={Boolean(selected[item.localId])}
                            disabled={!clearable}
                            aria-label={t("bulk.selectRow", { title: item.filename })}
                            onChange={(event) => toggleRow(item.localId, event.target.checked)}
                          />
                        </td>
                        <td>
                          <strong className={styles.fileName}>{review?.documentTitle || item.filename}</strong>
                          <span className={styles.fileSub} title={item.filename}>{item.filename}</span>
                        </td>
                        <td>{statusText(item)}</td>
                        <td>{badgeList(item, review)}</td>
                        <td>
                          {clearable ? (
                            <button type="button" className={styles.linkButton} onClick={() => requestDismissLocal([item], "dismiss")}>
                              {t("bulkImport.dismiss")}
                            </button>
                          ) : (
                            <span className={styles.note}>{t("bulkImport.incompleteFlag")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {message ? <p className={styles.note} role="status">{message}</p> : null}

      {panelItem && panelReview && typeof document !== "undefined" ? createPortal(
        <div className={styles.sidePanelBackdrop} onClick={() => setPanelId(null)}>
          <aside
            ref={panelRef}
            className={styles.sidePanel}
            role="dialog"
            aria-modal="true"
            aria-labelledby="bulk-import-panel-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className={styles.sidePanelHead}>
              <div>
                <h2 id="bulk-import-panel-title" className={styles.title}>{t("bulkImport.panelTitle")}</h2>
                <span className={styles.fileSub} title={panelItem.filename}>{panelItem.filename}</span>
              </div>
              <Button type="button" variant="secondary" onClick={() => setPanelId(null)}>{t("bulkImport.closePanel")}</Button>
            </div>
            <div className={styles.sidePanelBody}>
              {badgeList(panelItem, panelReview)}
              <p className={styles.note}>{t("bulkImport.extractCaution")}</p>
              <label className={team.filterLabel}>{t("documentTitle")}
                <input className={styles.input} value={panelReview.documentTitle} onChange={(event) => updateReview(panelItem.localId, { documentTitle: event.target.value })} />
              </label>
              <BulkSelect
                id="bulk-panel-subject"
                label={t("subject")}
                value={panelReview.subjectId}
                options={subjectOptions}
                search={subjectSearch}
                onChange={(subjectId) => updateReview(panelItem.localId, { subjectId, subjectMapping: subjectId ? "matched" : "" })}
              />
              {unmatchedNote(panelReview)}
              <BulkSelect
                id="bulk-panel-kind"
                label={t("materialType")}
                value={panelReview.resourceKind}
                options={kindOptions}
                onChange={(resourceKind) => updateReview(panelItem.localId, { resourceKind: resourceKind as TutorResourceKind | "", kindConfidence: resourceKind ? "high" : "" })}
              />
              <BulkSelect
                id="bulk-panel-country"
                label={t("country")}
                value={panelReview.countryCode}
                options={withSavedOption(countryOptions, panelReview.countryCode, panelReview.countryCode === "GH" ? "Ghana" : panelReview.countryCode)}
                onChange={(countryCode) => updateReview(panelItem.localId, { countryCode })}
              />
              <BulkSelect
                id="bulk-panel-curriculum"
                label={t("curriculum")}
                value={panelReview.curriculumCode}
                options={withSavedOption(curriculumOptions, panelReview.curriculumCode, savedCurriculum ? t(savedCurriculum.labelKey) : panelReview.curriculumCode)}
                onChange={(curriculumCode) => updateReview(panelItem.localId, { curriculumCode })}
              />
              <BulkSelect
                id="bulk-panel-level"
                label={t("level")}
                value={panelReview.levelCode}
                options={withSavedOption(levelOptions, panelReview.levelCode, savedLevel ? t(savedLevel.labelKey) : panelReview.levelCode)}
                onChange={(levelCode) => updateReview(panelItem.localId, { levelCode })}
              />
              <BulkSelect
                id="bulk-panel-language"
                label={t("language")}
                value={panelReview.languageCode}
                options={withSavedOption(languageOptions, panelReview.languageCode, savedLanguage ? t(savedLanguage.labelKey) : panelReview.languageCode)}
                allValue={null}
                onChange={(languageCode) => updateReview(panelItem.localId, { languageCode })}
              />
              <PublisherField
                id="bulk-panel-publisher"
                label={t("publisher")}
                value={panelReview.provenanceLabel}
                placeholder={TUTOR_CLIENT_SUPPLIED_PROVENANCE}
                requiredMark={null}
                onChange={(provenanceLabel) => updateReview(panelItem.localId, { provenanceLabel })}
              />
              <label className={team.filterLabel}>{t("bulkImport.provenanceNote")}
                <textarea className={styles.input} rows={3} value={panelReview.provenanceNote} onChange={(event) => updateReview(panelItem.localId, { provenanceNote: event.target.value })} />
              </label>
              {panelReview.yearHint ? <p className={styles.note}>SHS Year {panelReview.yearHint}</p> : null}
              {followUpBlock(panelItem)}
              {panelItem.originalId ? (
                <Link href={`${basePath}/original/${panelItem.originalId}`}>{t("bulkImport.openPreview")}</Link>
              ) : null}
            </div>
            <div className={styles.sidePanelFoot}>
              <Button type="button" variant="secondary" onClick={() => void saveMetadata([panelItem])}>{t("bulkImport.saveMetadata")}</Button>
              <Button type="button" variant="secondary" onClick={() => setPanelId(null)}>{t("bulkImport.closePanel")}</Button>
            </div>
          </aside>
        </div>,
        document.body,
      ) : null}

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
      <ConfirmDialog
        open={dismissConfirm !== null}
        title={
          dismissConfirm?.mode === "clearCompleted"
            ? t("bulkImport.clearCompletedTitle")
            : dismissConfirm?.mode === "clearSelected"
              ? t("bulkImport.clearSelectedTitle")
              : t("bulkImport.dismissTitle")
        }
        description={
          dismissConfirm?.unsaved
            ? t("bulkImport.unsavedClearWarning")
            : t("bulkImport.dismissBody", { count: dismissConfirm?.items.length ?? 0 })
        }
        cancelLabel={t("cancel")}
        confirmLabel={t("bulkImport.dismiss")}
        onCancel={() => setDismissConfirm(null)}
        onConfirm={confirmDismissLocal}
      />
      </>
      ) : null}
    </div>
  );
}
