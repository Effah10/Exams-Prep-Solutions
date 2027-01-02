"use client";

import { AlertCircle, ChevronLeft, ChevronRight, MoreHorizontal, Plus, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type Ref } from "react";

import { AdminSelect, AdminSelectField } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import paperStyles from "@/components/admin/content/exam-paper.module.css";
import { ActionMenu, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { AssetLightbox } from "@/components/admin/import/asset-lightbox";
import { RichContent } from "@/components/content/rich-content";
import { RichSourceEditor } from "@/components/content/rich-source-editor";
import { AttachAnswersForm, ImportAnswersReview } from "@/components/admin/import/import-answers-review";
import { DraftResetDialog } from "@/components/admin/import/draft-reset-dialog";
import { ImportArchiveDialog, ImportRemovalButton } from "@/components/admin/import/import-removal";
import { ImportSections } from "@/components/admin/import/import-sections";
import { TheoryReview } from "@/components/admin/import/import-theory-review";
import { PageTutorial } from "@/components/page-tutorial/page-tutorial";
import { questionFilterQuery } from "@/lib/content/question-rules";
import { paperDisplayName, parseExamPaperSession } from "@/lib/content/exam-paper-rules";
import { adminRoutes } from "@/lib/constants/routes";
import {
  answerContentChanged,
  canBulkConfirmImportItem,
  confirmationText,
  relocateImportAsset,
  replaceStatementLabel,
  statementLabelInQuestion,
  hasBlockingImportWarnings,
  importDocumentKind,
  importPaperTypeConflict,
  importResolvedPaperTypeConflict,
  importUiStatus,
  objectiveSaveAcknowledgements,
  isExplanationMismatchWarning,
  isExplanationWarning,
  isReviewConfirmationWarning,
  type ImportUiStatus,
  type ImportWorking,
} from "@/lib/import/batch-rules";
import type { ImportBatchItemRecord, ImportBatchRecord, ImportPaperOption, ImportSubjectOption } from "@/lib/import/import-batch-supabase";
import {
  formatItemIdentity,
  matchesReviewScope,
  theorySectionKey,
  UNSECTIONED_THEORY_KEY,
  type ImportReviewScope,
} from "@/lib/import/item-identity";
import { UnsupportedContentPanel } from "@/components/admin/import/unsupported-content-panel";
import {
  mergeOptionStructureAcknowledgements,
  nextMissingOptionLabel,
  proposeExplanationOptionPeel,
  proposeJoinedOptionSplit,
  proposeStemOptionSplit,
} from "@/lib/import/option-correction";
import { isImportWarningResolved, warningInstanceKey } from "@/lib/import/warning-identity";
import { optionLabelsUnique } from "@/lib/import/mixed-recovery";
import { importSharesMixedPaper } from "@/lib/import/mixed-destination";

function linkedPaperId(batch: ImportBatchRecord, item: ImportBatchItemRecord) {
  if (item.sectionId) return batch.sections.find((section) => section.id === item.sectionId)?.examPaperId ?? null;
  return batch.examPaperId;
}
import {
  attachImportPaperAction,
  bulkConfirmImportAnswersAction,
  confirmAndSaveSelectedImportItemsAction,
  confirmBulkLinkExactMatchesAction,
  loadImportItemVersionAction,
  applyImportReparseAction,
  applyReprocessTheoryAction,
  previewBulkLinkExactMatchesAction,
  previewImportReparseAction,
  previewReprocessTheoryAction,
  publishImportPaperAction,
  recordBulkImportSaveAction,
  saveImportItemAction,
  saveReadyImportItemsAction,
  signImportAssetAction,
  updateImportItemAction,
  type BulkSaveItemResult,
  type ExactReusePreviewResult,
  type ImportReparsePreview,
  type PublishIssue,
  type TheoryReprocessPreview,
  type UpdateImportItemResult,
} from "@/lib/import/import-batch-actions";
import { reuseStateLabel } from "@/lib/import/exact-reuse";
import { compareImportStamps } from "@/lib/import/import-stamp";
import { bulkReviewTheoryAction, saveReadyTheoryItemsAction, type TheoryBulkSkip } from "@/lib/import/theory-import-actions";
import { importItemContentKey } from "@/lib/import/import-content-key";
import { theoryDisplayStatus, theoryReviewBlocked, theorySuggestionRevision } from "@/lib/import/theory-review-status";
import type { TheoryApproval } from "@/lib/import/theory-stage";
import { cn } from "@/utils/cn";
import { ImportExtractionRepairPanel } from "@/components/admin/import/import-extraction-repair-panel";

type ImportListFilter = ImportUiStatus | "blocked" | "all";

type UpdateImportItemFn = (
  previous: unknown,
  formData: FormData,
) => Promise<UpdateImportItemResult>;

type PaperOption = ImportPaperOption;
type TopicOption = { id: string; name: string };

type PendingKind = "save" | "skip" | "resolve" | "bulk" | "bulkSave" | "theoryBulk" | "publish" | "linkExact" | null;
type ExactReusePreview = Extract<ExactReusePreviewResult, { ok: true }>;

/** Items per Server Function call. Calls are dispatched one at a time, so this also sets the progress step. */
const BULK_SAVE_CHUNK = 4;

type BulkFailure = { itemId: string; number: number; error: NonNullable<BulkSaveItemResult["error"]> };
type BulkReport = { saved: number; alreadySaved: number; needsReview: number; failed: BulkFailure[] };
type SavedOverride = {
  updatedAt: string;
  reviewState: ImportBatchItemRecord["reviewState"];
  savedQuestionId: string | null;
  heldForReview?: boolean;
  answerConfirmed?: boolean;
  resolvedWarnings?: string[];
};

const ITEM_ISSUE_CODES = ["needs_review", "unconfirmed", "explanation", "not_publishable"] as const;
type IssueGroupKey = "unsaved_ready" | (typeof ITEM_ISSUE_CODES)[number];

const CONFIRM_SAVE_REASON_KEYS = new Set([
  "missing_figure",
  "blocking_warning",
  "missing_or_ambiguous_answer",
  "theory_separate",
  "excluded",
  "confirm_failed",
  "save_failed",
  "duplicate",
  "paperRequired",
  "paperTypeConflict",
  "stale",
  "notReady",
  "paperLink",
]);

const BULK_ERROR_KEYS = new Set([
  "permission",
  "invalid",
  "conflict",
  "saveFailed",
  "answer",
  "warnings",
  "duplicate",
  "paperRequired",
  "paperTypeConflict",
  "locked",
  "protected",
  "paperLink",
  "mixedCapacity",
  "busy",
  "notApproved",
  "scope",
  "marks",
  "duplicatePaper",
]);

function confirmSaveReasonLabel(t: ReturnType<typeof useTranslations<"admin.import">>, reason: string) {
  if (CONFIRM_SAVE_REASON_KEYS.has(reason)) {
    return t(`confirmSaveReason.${reason}` as "confirmSaveReason.blocking_warning");
  }
  if (BULK_ERROR_KEYS.has(reason)) {
    return t(`bulkErrors.${reason}` as "bulkErrors.saveFailed");
  }
  return reason;
}

function itemPreview(item: ImportBatchItemRecord) {
  if (item.itemKind !== "theory") return item.working.questionText;
  const prompt = item.theory?.prompt?.trim() || "";
  const label = item.theory?.sourceLabel?.trim() || "";
  if (prompt && prompt !== label) return prompt;
  return firstTheoryPrompt(item.theory?.parts ?? []) || prompt || item.working.questionText;
}

function firstTheoryPrompt(parts: NonNullable<ImportBatchItemRecord["theory"]>["parts"]): string {
  for (const part of parts) {
    const text = part.prompt.trim();
    if (text && text !== part.label) return text;
    const nested = firstTheoryPrompt(part.parts);
    if (nested) return nested;
  }
  return "";
}

function itemNumber(item: Pick<ImportBatchItemRecord, "sourceNumber" | "sequence">) {
  return item.sourceNumber ?? item.sequence;
}

type SaveHooks = {
  onOk?: (
    updatedAt: string,
    meta?: {
      held?: boolean;
      savedQuestionId?: string | null;
      reviewState?: string;
      resolvedWarnings?: string[];
    },
  ) => void;
  onError?: (error: string) => void;
};

function workingSnapshot(working: ImportWorking) {
  return JSON.stringify(working);
}

export function ImportWorkspace({
  batch,
  initialItemId,
  papers,
  subjects = [],
  topics,
  listHref,
  paperHref,
  paperLabel,
  resume = false,
  canPermanentlyDelete = false,
  destinationPaperId,
  updateItemAction = updateImportItemAction,
  saveItemAction = saveImportItemAction,
  externalTimestamps,
}: {
  batch: ImportBatchRecord;
  initialItemId?: string;
  papers: PaperOption[];
  subjects?: ImportSubjectOption[];
  topics: TopicOption[];
  listHref: string;
  paperHref?: string;
  paperLabel?: string;
  resume?: boolean;
  canPermanentlyDelete?: boolean;
  destinationPaperId?: string;
  updateItemAction?: UpdateImportItemFn;
  saveItemAction?: UpdateImportItemFn;
  externalTimestamps?: Record<string, string>;
}) {
  const t = useTranslations("admin.import");
  const draftResetT = useTranslations("admin.import.draftReset");
  const paperTypesT = useTranslations("admin.examPapers.types");
  const paperSessionsT = useTranslations("admin.examPapers.sessions");
  const router = useRouter();
  const [filter, setFilter] = useState<ImportListFilter>(
    () => (!initialItemId && (batch.progress?.needs ?? 0) > 0 ? "needs_review" : "all"),
  );
  const [reviewScope, setReviewScope] = useState<ImportReviewScope>("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(initialItemId ?? null);
  const [notice, setNotice] = useState<string | null>(null);
  const [removedItemIds, setRemovedItemIds] = useState<Set<string>>(() => new Set());
  const [removedBatchId, setRemovedBatchId] = useState(batch.id);
  if (removedBatchId !== batch.id) {
    setRemovedBatchId(batch.id);
    setRemovedItemIds(new Set());
  }
  const [publishIssues, setPublishIssues] = useState<PublishIssue[] | null>(null);
  const [exactReusePreview, setExactReusePreview] = useState<ExactReusePreview | null>(null);
  const [navOpen, setNavOpen] = useState(false);
  const itemListRef = useRef<HTMLOListElement | null>(null);
  const [pendingKind, setPendingKind] = useState<PendingKind>(null);
  const [navGuard, setNavGuard] = useState<{ targetId: string } | null>(null);
  const [bulkGuard, setBulkGuard] = useState<{ onlyIds: string[] | null } | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkReport, setBulkReport] = useState<BulkReport | null>(null);
  const [overrides, setOverrides] = useState<Record<string, SavedOverride>>({});
  const [removeOpen, setRemoveOpen] = useState(false);
  const [confirmScopePrompt, setConfirmScopePrompt] = useState<{
    visibleIds: string[];
    allIds: string[];
    hiddenCount: number;
  } | null>(null);
  const [draftResetOpen, setDraftResetOpen] = useState(false);
  const [reparsePreview, setReparsePreview] = useState<ImportReparsePreview | null>(null);
  const [reparseBusy, setReparseBusy] = useState(false);
  const [theoryReprocessPreview, setTheoryReprocessPreview] = useState<TheoryReprocessPreview | null>(null);
  const [theoryReprocessBusy, setTheoryReprocessBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editorDirty, setEditorDirty] = useState(false);
  const [approvalPatches, setApprovalPatches] = useState<Record<string, Record<string, TheoryApproval>>>({});
  const [theoryBulk, setTheoryBulk] = useState<{ mode: "suggestions" | "items" | "save"; completed: number; skipped: TheoryBulkSkip[] } | null>(null);
  const summaryRef = useRef<HTMLElement>(null);
  const editorPaneRef = useRef<HTMLDivElement>(null);
  const reviewScrollRef = useRef(0);
  const focusSummaryRef = useRef(false);
  const dirtyRef = useRef(false);
  const pendingNavRef = useRef<string | null>(null);
  const pendingBulkRef = useRef<{ onlyIds: string[] | null } | null>(null);
  const saveCurrentRef = useRef<(() => void) | null>(null);
  /** One workspace write at a time; set synchronously so a double click cannot race the pending re-render. */
  const writeLockRef = useRef(false);
  const stampsRef = useRef<Record<string, string>>({});
  const openItemRef = useRef<string | null>(null);
  const [itemTimestamps, setItemTimestamps] = useState<Record<string, string>>(() =>
    Object.fromEntries(batch.items.map((item) => [item.id, item.updatedAt])),
  );
  const [, startTransition] = useTransition();

  const workspaceItems = useMemo(
    () => batch.items.filter((item) => !removedItemIds.has(item.id)),
    [batch.items, removedItemIds],
  );

  useEffect(() => {
    setItemTimestamps((previous) => {
      const next = { ...previous };
      for (const item of batch.items) {
        const local = stampsRef.current[item.id];
        const order = local ? compareImportStamps(item.updatedAt, local) : 1;
        const editingThisItem = dirtyRef.current && openItemRef.current === item.id;
        if (!local || (order != null && order > 0 && !editingThisItem)) {
          next[item.id] = item.updatedAt;
          stampsRef.current[item.id] = item.updatedAt;
        }
      }
      return next;
    });
  }, [batch.id, batch.items]);

  /** Bulk results are shown at once; a later page load replaces them as soon as it carries the same or a newer version. */
  const allItems = useMemo(
    () =>
      workspaceItems.map((item) => {
        const override = overrides[item.id];
        const order = override ? compareImportStamps(override.updatedAt, item.updatedAt) : null;
        let effective = override && order != null && order >= 0
          ? {
              ...item,
              reviewState: override.reviewState,
              savedQuestionId: override.savedQuestionId,
              updatedAt: override.updatedAt,
              heldForReview: override.heldForReview ?? item.heldForReview,
              answerConfirmed: override.answerConfirmed ?? item.answerConfirmed,
              resolvedWarnings: override.resolvedWarnings ?? item.resolvedWarnings,
            }
          : item;
        const patch = approvalPatches[effective.id];
        if (patch && effective.theory) {
          const approvals = { ...effective.theory.approvals };
          for (const [key, value] of Object.entries(patch)) {
            const server = effective.theory.approvals[key];
            if (server?.by) continue;
            approvals[key] = value;
          }
          effective = { ...effective, theory: { ...effective.theory, approvals } };
        }
        const hasUnresolvedExactMatch =
          effective.duplicateMatches.some((match) => match.kind === "exact" && match.targetType === "bank_question") &&
          effective.duplicateDecision !== "link_existing" &&
          effective.duplicateDecision !== "new" &&
          effective.reviewState !== "saved";
        const paperNumberOccupied =
          Boolean(effective.paperNumberOccupancy) &&
          effective.duplicateDecision !== "link_existing" &&
          effective.duplicateDecision !== "new" &&
          effective.reviewState !== "saved";
        const status = effective.itemKind === "theory"
          ? theoryDisplayStatus({
            reviewState: effective.reviewState,
            warnings: effective.warnings,
            resolvedWarnings: effective.resolvedWarnings,
            sectionPaperId: batch.sections.find((section) => section.id === effective.sectionId)?.examPaperId ?? null,
            theory: effective.theory,
            theoryExtracted: effective.theoryExtracted,
            paperNumberOccupied,
            hasUnresolvedExactMatch,
          })
          : importUiStatus(effective);
        return { item: effective, status, display: status };
      }),
    [approvalPatches, batch.sections, overrides, workspaceItems],
  );

  const scopeTotals = useMemo(() => {
    const tally = { all: 0, objective: 0, theory: 0 };
    for (const entry of allItems) {
      tally.all += 1;
      if (entry.item.itemKind === "theory") tally.theory += 1;
      else tally.objective += 1;
    }
    return tally;
  }, [allItems]);

  const scopedItems = useMemo(
    () => allItems.filter((entry) => matchesReviewScope(entry.item, reviewScope)),
    [allItems, reviewScope],
  );

  const batchCounts = useMemo(() => {
    const tally = { total: allItems.length, needs: 0, ready: 0, saved: 0, skipped: 0, blocked: 0 };
    for (const entry of allItems) {
      if (entry.status === "needs_review") tally.needs += 1;
      else if (entry.status === "ready") tally.ready += 1;
      else if (entry.status === "saved") tally.saved += 1;
      else if (entry.status === "blocked") tally.blocked += 1;
      else tally.skipped += 1;
    }
    return tally;
  }, [allItems]);

  const counts = useMemo(() => {
    const tally = { total: scopedItems.length, needs: 0, ready: 0, saved: 0, skipped: 0, blocked: 0 };
    for (const entry of scopedItems) {
      if (entry.status === "needs_review") tally.needs += 1;
      else if (entry.status === "ready") tally.ready += 1;
      else if (entry.status === "saved") tally.saved += 1;
      else if (entry.status === "blocked") tally.blocked += 1;
      else tally.skipped += 1;
    }
    return tally;
  }, [scopedItems]);

  const listFor = useCallback(
    (nextFilter: ImportListFilter, nextSearch: string, nextScope: ImportReviewScope = reviewScope) => {
      const needle = nextSearch.trim().toLowerCase();
      return allItems.filter((entry) => {
        if (!matchesReviewScope(entry.item, nextScope)) return false;
        if (nextFilter !== "all" && entry.status !== nextFilter) return false;
        if (!needle) return true;
        const identity = formatItemIdentity(entry.item, t, batch.sections).toLowerCase();
        return (
          itemPreview(entry.item).toLowerCase().includes(needle) ||
          String(itemNumber(entry.item)).includes(needle) ||
          identity.includes(needle)
        );
      });
    },
    [allItems, batch.sections, reviewScope, t],
  );

  const items = useMemo(() => listFor(filter, search, reviewScope), [listFor, filter, search, reviewScope]);
  const readyItems = scopedItems.filter((entry) => entry.status === "ready").map((entry) => entry.item);
  const groupedList = useMemo(() => {
    if (reviewScope !== "theory") return [{ key: "all", label: null as string | null, entries: items }];
    const groups = new Map<string, typeof items>();
    for (const entry of items) {
      const key = theorySectionKey(entry.item);
      const list = groups.get(key) ?? [];
      list.push(entry);
      groups.set(key, list);
    }
    return [...groups.entries()].map(([key, entries]) => ({
      key,
      label: key === UNSECTIONED_THEORY_KEY ? null : key.replace(/^SECTION\s+/i, "") || key,
      entries,
    }));
  }, [items, reviewScope]);

  const selectedEntry = (selectedId ? allItems.find((entry) => entry.item.id === selectedId) : null) ?? items[0] ?? null;
  const current = selectedEntry?.item ?? null;
  const position = current ? items.findIndex((entry) => entry.item.id === current.id) : -1;
  const previousId = position > 0 ? items[position - 1]!.item.id : null;
  const nextId = position < 0 ? (items[0]?.item.id ?? null) : (items[position + 1]?.item.id ?? null);
  const currentId = current?.id ?? null;
  useEffect(() => {
    openItemRef.current = currentId;
  }, [currentId]);

  const stampFor = (itemId: string) =>
    stampsRef.current[itemId] ?? externalTimestamps?.[itemId] ?? itemTimestamps[itemId] ?? batch.items.find((row) => row.id === itemId)?.updatedAt ?? "";

  const mergeStamp = (itemId: string, updatedAt?: string) => {
    if (!itemId || !updatedAt) return;
    stampsRef.current[itemId] = updatedAt;
    setItemTimestamps((prev) => ({ ...prev, [itemId]: updatedAt }));
  };

  const runItemUpdate = useCallback(
    (formData: FormData, kind: PendingKind, hooks?: SaveHooks) => {
      if (writeLockRef.current) return;
      writeLockRef.current = true;
      formData.set("batchId", batch.id);
      setPendingKind(kind);
      const action = kind === "save" ? saveItemAction : updateItemAction;
      startTransition(async () => {
        let continueBulk: { onlyIds: string[] | null } | null = null;
        try {
          const result = await action({}, formData);
          if (result && "error" in result) {
            hooks?.onError?.(result.error);
            pendingNavRef.current = null;
            pendingBulkRef.current = null;
            setNavGuard(null);
            if (result.error === "conflict") setNotice(t("conflictNotice"));
            else if (result.error === "answer" || result.error === "warnings" || result.error === "duplicate" || result.error === "protected") setNotice(null);
            else setNotice(t(`errors.${result.error}` as "errors.permission"));
          } else if (result && "updatedAt" in result && result.updatedAt) {
            const savedId = String(formData.get("itemId") ?? "");
            mergeStamp(savedId, result.updatedAt);
            dirtyRef.current = false;
            const nextState = (result.reviewState ?? batch.items.find((row) => row.id === savedId)?.reviewState ?? "pending") as ImportBatchItemRecord["reviewState"];
            const override: SavedOverride = {
              updatedAt: result.updatedAt,
              reviewState: nextState,
              savedQuestionId: result.savedQuestionId ?? null,
              heldForReview: Boolean(result.held),
              answerConfirmed: result.answerConfirmed,
              resolvedWarnings: result.resolvedWarnings,
            };
            setOverrides((previous) => ({ ...previous, [savedId]: override }));
            if (kind === "save") {
              if (result.savedQuestionId && nextState === "saved") setNotice(t("savedToBank"));
              else if (nextState === "approved" && result.answerConfirmed && !result.held) setNotice(t("readySaved"));
              else if (result.held || (nextState === "pending" && !result.savedQuestionId)) setNotice(t("changesSavedNotBank"));
              else setNotice(t("changesSaved"));
            } else {
              setNotice(null);
            }
            hooks?.onOk?.(result.updatedAt, {
              held: Boolean(result.held),
              savedQuestionId: result.savedQuestionId ?? null,
              reviewState: nextState,
              resolvedWarnings: result.resolvedWarnings,
            });
            router.refresh();
            if (pendingNavRef.current != null) {
              setSelectedId(pendingNavRef.current);
              pendingNavRef.current = null;
              setNavGuard(null);
            }
            continueBulk = pendingBulkRef.current;
            pendingBulkRef.current = null;
          }
        } finally {
          writeLockRef.current = false;
          setPendingKind(null);
          setBulkGuard(null);
        }
        if (continueBulk) setQueuedBulk(continueBulk);
      });
    },
    [batch.id, router, saveItemAction, t, updateItemAction],
  );

  /** Started after the guard's save has rendered, so the item it just saved is no longer counted as ready. */
  const [queuedBulk, setQueuedBulk] = useState<{ onlyIds: string[] | null } | null>(null);

  const runBulkSave = (onlyIds: string[] | null) => {
    if (writeLockRef.current) return;
    const targets = readyItems.filter((item) => !onlyIds || onlyIds.includes(item.id));
    const objectiveTargets = targets.filter((item) => item.itemKind !== "theory");
    const objectiveLinked = objectiveTargets.filter((item) => linkedPaperId(batch, item));
    const theoryTargets = targets.filter((item) => item.itemKind === "theory");
    if (!targets.length || (objectiveLinked.length === 0 && theoryTargets.length === 0)) return;
    const savedBefore = batchCounts.saved;
    writeLockRef.current = true;
    setPendingKind("bulkSave");
    setBulkReport(null);
    setNotice(null);
    setBulkProgress({ done: 0, total: targets.length });
    const numbers = new Map(targets.map((item) => [item.id, itemNumber(item)]));
    startTransition(async () => {
      const results: BulkSaveItemResult[] = [];
      try {
        const groups = [
          { kind: "objective" as const, items: objectiveLinked },
          { kind: "theory" as const, items: theoryTargets },
        ];
        const objectiveUnlinked = objectiveTargets.filter((item) => !linkedPaperId(batch, item));
        if (objectiveUnlinked.length) {
          results.push(...objectiveUnlinked.map((item) => ({ itemId: item.id, outcome: "failed" as const, error: "paperRequired" as const })));
        }
        let done = objectiveUnlinked.length;
        let stop = false;
        for (const group of groups) {
          if (stop) break;
          for (let start = 0; start < group.items.length; start += BULK_SAVE_CHUNK) {
            const slice = group.items.slice(start, start + BULK_SAVE_CHUNK);
            const chunk = slice.map((item) => ({ itemId: item.id, expectedUpdatedAt: stampFor(item.id), contentKey: importItemContentKey(item) }));
            let outcome: Awaited<ReturnType<typeof saveReadyImportItemsAction>> | null = null;
            try {
              outcome = group.kind === "theory"
                ? await saveReadyTheoryItemsAction(batch.id, chunk)
                : await saveReadyImportItemsAction(batch.id, chunk);
            } catch {
              outcome = null;
            }
            if (!outcome || "error" in outcome) {
              const reason = outcome && "error" in outcome ? outcome.error : null;
              const error: BulkSaveItemResult["error"] =
                reason === "permission" || reason === "paperRequired" || reason === "paperTypeConflict" ? reason : "saveFailed";
              const rest: BulkSaveItemResult[] = group.items.slice(start).map((item) => ({ itemId: item.id, outcome: "failed", error }));
              results.push(...(error === "permission" || error === "paperRequired" || error === "paperTypeConflict" ? rest : rest.slice(0, chunk.length)));
              if (error === "permission" || error === "paperRequired" || error === "paperTypeConflict") stop = true;
              if (stop) break;
            } else {
              const saved: Record<string, SavedOverride> = {};
              for (const result of outcome.results) {
                results.push(result);
                if (result.outcome === "saved" && result.updatedAt) {
                  mergeStamp(result.itemId, result.updatedAt);
                  saved[result.itemId] = { updatedAt: result.updatedAt, reviewState: "saved", savedQuestionId: result.savedQuestionId ?? null };
                }
              }
              if (Object.keys(saved).length) setOverrides((previous) => ({ ...previous, ...saved }));
            }
            done += slice.length;
            setBulkProgress({ done: Math.min(done, targets.length), total: targets.length });
          }
        }
        const savedCount = results.filter((result) => result.outcome === "saved").length;
        const already = results.filter((result) => result.outcome === "already_saved").length;
        const held = results.filter((result) => result.outcome === "needs_review").length;
        const failed = results
          .filter((result) => result.outcome === "failed")
          .map((result) => ({ itemId: result.itemId, number: numbers.get(result.itemId) ?? 0, error: result.error ?? "saveFailed" }));
        const report = { saved: savedCount, alreadySaved: savedBefore + already, needsReview: held, failed };
        setBulkReport(report);
        setBulkProgress(null);
        if (savedCount > 0) setPublishIssues(null);
        router.refresh();
        void recordBulkImportSaveAction(batch.id, { saved: savedCount, alreadySaved: report.alreadySaved, needsReview: report.needsReview, failed: failed.length });
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };
  const runBulkSaveRef = useRef(runBulkSave);
  useEffect(() => {
    runBulkSaveRef.current = runBulkSave;
  });
  useEffect(() => {
    if (!queuedBulk || pendingKind) return;
    const timer = window.setTimeout(() => {
      setQueuedBulk(null);
      runBulkSaveRef.current(queuedBulk.onlyIds);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [queuedBulk, pendingKind]);

  const requestBulkSave = (onlyIds: string[] | null) => {
    if (writeLockRef.current) return;
    if (dirtyRef.current) setBulkGuard({ onlyIds });
    else runBulkSave(onlyIds);
  };

  useEffect(() => {
    if (pendingKind !== "bulkSave") return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pendingKind]);

  useEffect(() => {
    if (!focusSummaryRef.current || !publishIssues?.length) return;
    focusSummaryRef.current = false;
    const node = summaryRef.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    node.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [publishIssues]);

  const paperName = paperLabel ?? batch.paperTitle ?? papers.find((paper) => paper.id === batch.examPaperId)?.title ?? null;
  const bulkConfirmEligibleCount = useMemo(
    () =>
      allItems.filter(
        (entry) =>
          entry.item.itemKind !== "theory" &&
          matchesReviewScope(entry.item, reviewScope === "theory" ? "objective" : reviewScope) &&
          canBulkConfirmImportItem(entry.item),
      ).length,
    [allItems, reviewScope],
  );
  const eligibleInFilter = useMemo(
    () => items.filter((entry) => {
      if (entry.status === "skipped") return false;
      if (entry.item.itemKind === "theory") return entry.status === "ready";
      return canBulkConfirmImportItem(entry.item) || entry.status === "ready";
    }),
    [items],
  );
  const selectedReadyCount = useMemo(
    () => selectedIds.filter((id) => allItems.find((entry) => entry.item.id === id)?.status === "ready").length,
    [allItems, selectedIds],
  );
  const tutorialSteps = useMemo(
    () => [
      { title: t("tutorial.steps.prepareTitle"), body: t("tutorial.steps.prepareBody") },
      { title: t("tutorial.steps.uploadTitle"), body: t("tutorial.steps.uploadBody") },
      { title: t("tutorial.steps.reviewTitle"), body: t("tutorial.steps.reviewBody") },
      { title: t("tutorial.steps.saveTitle"), body: t("tutorial.steps.saveBody") },
      { title: t("tutorial.steps.publishTitle"), body: t("tutorial.steps.publishBody") },
    ],
    [t],
  );
  const tutorialNotes = useMemo(
    () => [
      { term: t("tutorial.notes.objectiveTerm"), body: t("tutorial.notes.objectiveBody") },
      { term: t("tutorial.notes.theoryTerm"), body: t("tutorial.notes.theoryBody") },
      { term: t("tutorial.notes.mixedTerm"), body: t("tutorial.notes.mixedBody") },
      { term: t("tutorial.notes.draftTerm"), body: t("tutorial.notes.draftBody") },
      { term: t("tutorial.notes.publishedTerm"), body: t("tutorial.notes.publishedBody") },
      { term: t("tutorial.notes.suggestionTerm"), body: t("tutorial.notes.suggestionBody") },
    ],
    [t],
  );

  useEffect(() => {
    const scrollHost = editorPaneRef.current?.querySelector(`.${styles.reviewBody}`);
    if (scrollHost instanceof HTMLElement && reviewScrollRef.current > 0) {
      scrollHost.scrollTop = reviewScrollRef.current;
    }
  }, [currentId]);

  useEffect(() => {
    if (!currentId || !itemListRef.current) return;
    const active = itemListRef.current.querySelector(`[data-item-id="${currentId}"]`);
    if (active instanceof HTMLElement) {
      active.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "smooth" });
    }
  }, [currentId]);

  const answersOnly =
    batch.documentRole === "answers" || (batch.items.length === 0 && batch.answerKey != null);
  const linkedPaper = batch.examPaperId ? papers.find((paper) => paper.id === batch.examPaperId) ?? null : null;
  const documentKind = useMemo(
    () =>
      importDocumentKind(
        batch.items.map((item) => item.itemKind),
        (batch.summary.contentKind as string | null) ?? null,
      ) ?? batch.documentKind,
    [batch],
  );
  const paperTypeConflict = useMemo(
    () =>
      importResolvedPaperTypeConflict({
        documentKind,
        batchPaperType: linkedPaper?.paperType ?? null,
        sections: batch.sections.map((section) => ({
          kind: section.kind,
          paperType: section.linkedPaper?.paperType ?? null,
        })),
      }),
    [batch.sections, documentKind, linkedPaper?.paperType],
  );
  const contentKindMismatch = Boolean(batch.summary.contentKindMismatch);
  const declaredContentKind =
    typeof batch.summary.declaredContentKind === "string" ? batch.summary.declaredContentKind : null;
  const detectedContentKind =
    typeof batch.summary.contentKind === "string" ? batch.summary.contentKind : documentKind;

  if (batch.items.length === 0) {
    if (answersOnly) {
      return <ImportAnswersReview batch={batch} listHref={listHref} />;
    }
    return (
      <section className={styles.panel}>
        <p className={styles.hint}>{t("emptyBatch")}</p>
        <Link href={listHref} className={common.buttonSecondary}>{t("backToList")}</Link>
      </section>
    );
  }

  const runPublish = () => {
    if (writeLockRef.current) return;
    writeLockRef.current = true;
    setPendingKind("publish");
    setPublishIssues(null);
    startTransition(async () => {
      try {
        const outcome = await publishImportPaperAction(batch.id);
        if ("error" in outcome) {
          focusSummaryRef.current = true;
          setPublishIssues(outcome.issues?.length ? outcome.issues : [{ code: outcome.error === "permission" ? "permission" : "not_ready" }]);
          setNotice(null);
        } else {
          setPublishIssues(null);
          setNotice(t("publishedPaper"));
          router.refresh();
        }
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const requestNavigate = (targetId: string | null) => {
    if (!targetId || targetId === current?.id) return;
    const scrollHost = editorPaneRef.current?.querySelector(`.${styles.reviewBody}`);
    if (scrollHost instanceof HTMLElement) reviewScrollRef.current = scrollHost.scrollTop;
    if (dirtyRef.current) setNavGuard({ targetId });
    else setSelectedId(targetId);
  };

  const changeList = (nextFilter: ImportListFilter, nextSearch: string, nextScope: ImportReviewScope = reviewScope) => {
    if (nextFilter !== filter || nextScope !== reviewScope) setSelectedIds([]);
    else if (nextSearch !== search) {
      const visible = new Set(listFor(nextFilter, nextSearch, nextScope).map((entry) => entry.item.id));
      setSelectedIds((previous) => previous.filter((id) => visible.has(id)));
    }
    setFilter(nextFilter);
    setSearch(nextSearch);
    setReviewScope(nextScope);
    if (editorDirty) {
      setSelectedId(current?.id ?? null);
      return;
    }
    setSelectedId(listFor(nextFilter, nextSearch, nextScope)[0]?.item.id ?? null);
  };

  const openIssueItem = (itemId: string) => {
    if (filter !== "all" || search) {
      setFilter("all");
      setSearch("");
    }
    requestNavigate(itemId);
  };

  const runBulkConfirm = (itemIds?: string[]) => {
    if (writeLockRef.current) return;
    writeLockRef.current = true;
    setPendingKind("bulk");
    const formData = new FormData();
    formData.set("batchId", batch.id);
    const ids = itemIds ?? (selectedIds.length ? selectedIds : []);
    for (const id of ids) formData.append("itemId", id);
    startTransition(async () => {
      try {
        const result = await bulkConfirmImportAnswersAction(formData, ids.length ? ids : undefined);
        if (result && "items" in result) {
          const confirmed = new Map(result.items.map((item) => [item.id, item.updatedAt]));
          setOverrides((previous) => {
            const next = { ...previous };
            for (const item of batch.items) {
              const updatedAt = confirmed.get(item.id);
              if (!updatedAt) continue;
              next[item.id] = {
                updatedAt,
                reviewState: "approved",
                savedQuestionId: item.savedQuestionId,
                heldForReview: false,
                answerConfirmed: true,
                resolvedWarnings: item.resolvedWarnings,
              };
            }
            return next;
          });
          for (const item of result.items) mergeStamp(item.id, item.updatedAt);
          setNotice(t("bulkConfirmed", { count: result.count }));
        } else if (result && "error" in result) {
          setNotice(t(`errors.${result.error}` as "errors.permission"));
        }
        router.refresh();
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const executeConfirmAndSave = (targetIds: string[]) => {
    if (writeLockRef.current || !targetIds.length) return;
    writeLockRef.current = true;
    setPendingKind("bulk");
    setConfirmScopePrompt(null);
    startTransition(async () => {
      try {
        const result = await confirmAndSaveSelectedImportItemsAction(batch.id, targetIds);
        if ("error" in result) {
          setNotice(t(`errors.${result.error}` as "errors.permission"));
          return;
        }
        for (const item of result.updatedVersions) mergeStamp(item.id, item.updatedAt);
        const doneIds = new Set([...result.saved.map((r) => r.itemId), ...result.alreadySaved.map((r) => r.itemId)]);
        setSelectedIds((prev) => prev.filter((id) => !doneIds.has(id)));
        const blockerList = result.needsReview
          .map((row) => `Q${row.sourceNumber ?? "?"} (${confirmSaveReasonLabel(t, row.reason)})`)
          .join(", ");
        setNotice(
          blockerList
            ? t("confirmAndSaveReportWithBlockers", {
                saved: result.saved.length,
                alreadySaved: result.alreadySaved.length,
                needsReview: result.needsReview.length,
                blockers: blockerList,
              })
            : t("confirmAndSaveReport", {
                saved: result.saved.length,
                alreadySaved: result.alreadySaved.length,
                needsReview: result.needsReview.length,
              }),
        );
        router.refresh();
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const runConfirmAndSaveSelected = () => {
    if (writeLockRef.current || !selectedIds.length) return;
    const visibleIdSet = new Set(items.map((entry) => entry.item.id));
    const visibleSelected = selectedIds.filter((id) => visibleIdSet.has(id));
    const hiddenCount = selectedIds.length - visibleSelected.length;
    if (hiddenCount > 0) {
      setConfirmScopePrompt({ visibleIds: visibleSelected, allIds: [...selectedIds], hiddenCount });
      return;
    }
    executeConfirmAndSave([...selectedIds]);
  };

  const membership = batch.paperMembership ?? null;
  const sectionMemberships = batch.sectionMemberships ?? [];
  const missingFromPaper = membership ? Math.max(0, membership.savedTotal - membership.savedOnPaper) : 0;
  const missingBySection = sectionMemberships.filter((row) => row.missing > 0);
  const busy = pendingKind !== null;
  const hasTheory = allItems.some((entry) => entry.item.itemKind === "theory");
  const hasObjective = allItems.some((entry) => entry.item.itemKind !== "theory");
  const theoryOnly = hasTheory && !hasObjective;
  const awaitingExactReuseCount = allItems.filter((entry) => {
    const hasExact = entry.item.duplicateMatches.some((match) => match.kind === "exact" && match.targetType === "bank_question");
    return (
      reuseStateLabel({
        reviewState: entry.item.reviewState,
        savedQuestionId: entry.item.savedQuestionId,
        duplicateDecision: entry.item.duplicateDecision,
        hasExactMatch: hasExact,
      }) === "awaiting_reuse"
    );
  }).length;
  const linkedPapersMissingDuration = (() => {
    const rows: { id: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const section of batch.sections) {
      const paper = section.linkedPaper;
      if (!paper || paper.durationMinutes != null || seen.has(paper.id)) continue;
      seen.add(paper.id);
      rows.push({
        id: paper.id,
        label: [paper.subject, paper.year, section.kind].filter(Boolean).join(" · ") || section.sourceTitle || section.kind,
      });
    }
    return rows;
  })();
  const warningBlocked = allItems.some((entry) => {
    const item = entry.item;
    if (item.itemKind === "theory") {
      return theoryReviewBlocked(item.warnings, item.resolvedWarnings);
    }
    return hasBlockingImportWarnings(item.warnings, item.resolvedWarnings);
  });
  const stageStatus = warningBlocked && batchCounts.needs > 0 ? "blocked" : batchCounts.needs > 0 ? "needs" : batchCounts.ready > 0 ? "ready" : batchCounts.saved > 0 ? "saved" : "needs";
  const journeyStep = batchCounts.needs === 0 && batchCounts.ready === 0 && batchCounts.saved > 0 ? 4 : 3;
  const needsPaperLink = !batch.sections.length && !batch.examPaperId && batch.items.some((item) => item.itemKind !== "theory");
  const showPaperBar = Boolean(batch.sections.length) || needsPaperLink || (hasObjective && !answersOnly);
  const allEligibleInFilterSelected =
    eligibleInFilter.length > 0 && eligibleInFilter.every((entry) => selectedIds.includes(entry.item.id));
  const linkedSessionKey = parseExamPaperSession(linkedPaper?.session ?? batch.paperSession);
  const linkedPaperRichLabel = linkedPaper
    ? paperDisplayName({
        subjectName: subjects.find((subject) => subject.id === linkedPaper.subjectId)?.name ?? batch.paperSubject,
        year: linkedPaper.year ?? batch.paperYear,
        sessionLabel: linkedSessionKey ? paperSessionsT(linkedSessionKey) : null,
        typeLabel: linkedPaper.paperType ? paperTypesT(linkedPaper.paperType as "objective") : null,
      })
    : paperName;
  const canPublish = Boolean(batch.examPaperId) && linkedPaper?.status !== "published" && linkedPaper?.status !== "archived";

  const filterRow = (value: ImportListFilter, count: number) => (
    <button
      key={value}
      type="button"
      className={styles.filterRow}
      data-active={filter === value || undefined}
      data-testid={`import-filter-${value}`}
      aria-pressed={filter === value}
      onClick={() => changeList(value, search)}
    >
      <span>
        {value === "all"
          ? t("allQuestionsFilter")
          : value === "needs_review"
            ? t("needsAttentionFilter")
            : value === "saved"
              ? t("savedFromImportFilter")
              : t(`filters.${value}`)}
      </span>
      <span className={styles.filterCount}>{count}</span>
    </button>
  );

  const openExactReusePreview = () => {
    if (writeLockRef.current || busy) return;
    writeLockRef.current = true;
    setPendingKind("linkExact");
    startTransition(async () => {
      try {
        const result = await previewBulkLinkExactMatchesAction(batch.id);
        if ("error" in result) {
          setNotice(t(`errors.${result.error}` as "errors.permission"));
          return;
        }
        setExactReusePreview(result);
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const confirmExactReuse = () => {
    if (!exactReusePreview?.matches.length || writeLockRef.current) return;
    const ids = exactReusePreview.matches.map((row) => row.itemId);
    writeLockRef.current = true;
    setPendingKind("linkExact");
    startTransition(async () => {
      try {
        const result = await confirmBulkLinkExactMatchesAction(batch.id, ids);
        if ("error" in result) {
          setNotice(t(`errors.${result.error}` as "errors.permission"));
          return;
        }
        const saved: Record<string, SavedOverride> = {};
        for (const row of result.results) {
          if (!row.updatedAt) continue;
          saved[row.itemId] = {
            updatedAt: row.updatedAt,
            reviewState: row.reviewState === "saved" ? "saved" : row.reviewState === "approved" ? "approved" : "pending",
            savedQuestionId: row.savedQuestionId ?? null,
          };
          if (row.updatedAt) mergeStamp(row.itemId, row.updatedAt);
        }
        setOverrides((previous) => ({ ...previous, ...saved }));
        setExactReusePreview(null);
        setNotice(
          t("exactReuseResult", {
            linked: result.linked,
            alreadySaved: result.alreadySaved,
            failed: result.failed.length,
          }),
        );
        setBulkReport({
          saved: result.linked,
          alreadySaved: result.alreadySaved,
          needsReview: result.failed.length,
          failed: result.failed.map((row) => ({
            itemId: row.itemId,
            number: row.sourceNumber ?? 0,
            error: "saveFailed",
          })),
        });
        router.refresh();
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const visibleTheory = items.filter((entry) => entry.item.itemKind === "theory");
  const selectedTheory = visibleTheory.filter((entry) => selectedIds.includes(entry.item.id));
  const toggleSelected = (itemId: string) => {
    setSelectedIds((previous) => previous.includes(itemId) ? previous.filter((id) => id !== itemId) : [...previous, itemId]);
  };
  const runTheoryBulk = (mode: "suggestions" | "items" | "save") => {
    if (writeLockRef.current || !selectedTheory.length) return;
    const dirtyId = dirtyRef.current ? current?.id ?? null : null;
    const localSkips: TheoryBulkSkip[] = dirtyId && selectedIds.includes(dirtyId)
      ? [{ itemId: dirtyId, sourceNumber: current?.sourceNumber ?? null, reason: "unsaved" }]
      : [];
    const ids = selectedTheory.map((entry) => entry.item.id).filter((id) => id !== dirtyId);
    if (!ids.length) {
      setTheoryBulk({ mode, completed: 0, skipped: localSkips });
      return;
    }
    writeLockRef.current = true;
    setPendingKind("theoryBulk");
    startTransition(async () => {
      try {
        const result = await bulkReviewTheoryAction(batch.id, ids, mode);
        if ("error" in result) {
          setNotice(t(`errors.${result.error}` as "errors.permission"));
          return;
        }
        setTheoryBulk({ mode, completed: result.completed, skipped: [...result.skipped, ...localSkips] });
        for (const row of result.updated ?? []) mergeStamp(row.itemId, row.updatedAt);
        if (mode === "suggestions") {
          setApprovalPatches((previous) => {
            const next = { ...previous };
            for (const approval of result.approvedSuggestions) {
              const item = allItems.find((entry) => entry.item.id === approval.itemId)?.item;
              if (!item?.theory) continue;
              next[approval.itemId] = {
                ...(next[approval.itemId] ?? {}),
                [approval.key]: { by: "", at: "", revision: theorySuggestionRevision(item.theory, approval.key) },
              };
            }
            return next;
          });
        } else {
          setOverrides((previous) => {
            const next = { ...previous };
            for (const id of result.completedIds) {
              const item = allItems.find((entry) => entry.item.id === id)?.item;
              if (!item) continue;
              const serverStamp = result.updated?.find((row) => row.itemId === id)?.updatedAt;
              next[id] = {
                updatedAt: serverStamp ?? item.updatedAt,
                reviewState: mode === "save" ? "saved" : "approved",
                savedQuestionId: item.savedQuestionId,
              };
            }
            return next;
          });
        }
        router.refresh();
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const scopeTab = (value: ImportReviewScope, count: number, label: string) => (
    <button
      key={value}
      type="button"
      className={styles.scopeTab}
      data-active={reviewScope === value || undefined}
      data-testid={`import-scope-${value}`}
      aria-pressed={reviewScope === value}
      onClick={() => changeList(filter, search, value)}
    >
      {t("reviewScopeCount", { label, count })}
    </button>
  );

  const questionFilters = (
    <>
      {hasTheory && hasObjective ? (
        <div className={styles.scopeTabs} role="tablist" aria-label={t("reviewScopeAll")}>
          {scopeTab("all", scopeTotals.all, t("reviewScopeAll"))}
          {scopeTab("objective", scopeTotals.objective, t("reviewScopeObjective"))}
          {scopeTab("theory", scopeTotals.theory, t("reviewScopeTheory"))}
        </div>
      ) : null}
      <label className={styles.filterSearch}>
        <span className="sr-only">{t("searchQuestions")}</span>
        <input
          type="search"
          className={common.input}
          value={search}
          onChange={(event) => changeList(filter, event.currentTarget.value)}
          placeholder={t("searchPlaceholder")}
        />
      </label>
      <div className={styles.filterChips} role="group" aria-label={t("statusFilters")}>
        {filterRow("all", counts.total)}
        {filterRow("needs_review", counts.needs)}
        {filterRow("ready", counts.ready)}
        {filterRow("saved", counts.saved)}
        {hasTheory ? filterRow("blocked", counts.blocked) : null}
        {filterRow("skipped", counts.skipped)}
      </div>
    </>
  );

  const canBulkSave =
    readyItems.length > 0 && !readyItems.every((item) => item.itemKind !== "theory" && !linkedPaperId(batch, item));
  const saveActionCount = selectedIds.length ? selectedReadyCount : readyItems.length;
  const moreItems = [
    ...(paperHref && batch.examPaperId
      ? [{
          key: "open-paper",
          label: membership ? t("openPaperCount", { count: membership.paperTotal }) : t("openPaper"),
          onSelect: () => router.push(paperHref),
        }]
      : []),
    {
      key: "reparse",
      label: t("reparse.action"),
      disabled: busy || reparseBusy || theoryReprocessBusy || !hasObjective,
      onSelect: () => {
        setReparseBusy(true);
        void previewImportReparseAction(batch.id).then((result) => {
          setReparseBusy(false);
          if ("error" in result) {
            setNotice(t(`errors.${result.error}` as "errors.saveFailed"));
            return;
          }
          setReparsePreview(result.preview);
        });
      },
    },
    ...(hasTheory
      ? [
          {
            key: "reprocess-theory",
            label: t("reprocessTheory.action"),
            disabled: busy || reparseBusy || theoryReprocessBusy,
            onSelect: () => {
              setTheoryReprocessBusy(true);
              void previewReprocessTheoryAction(batch.id).then((result) => {
                setTheoryReprocessBusy(false);
                if ("error" in result) {
                  setNotice(t(`errors.${result.error}` as "errors.saveFailed"));
                  return;
                }
                setTheoryReprocessPreview(result.preview);
              });
            },
          },
        ]
      : []),
    ...(canPermanentlyDelete
      ? [{
          key: "draft-reset",
          label: destinationPaperId || batch.examPaperId ? draftResetT("menuDeleteReupload") : draftResetT("menuDeleteImport"),
          hint: draftResetT("menuHint"),
          tone: "danger" as const,
          disabled: busy,
          onSelect: () => setDraftResetOpen(true),
        }]
      : []),
    { key: "archive", label: t(batch.status === "abandoned" ? "restoreImport" : "archiveImport"), disabled: busy, onSelect: () => setRemoveOpen(true) },
  ];

  return (
    <div className={styles.workspaceShell} data-theory={theoryOnly || undefined}>
      {resume ? <p className={cn(common.banner, common.bannerInfo)} data-testid="import-resume-notice" role="status">{t("resumeNotice")}</p> : null}
      <header className={styles.batchHeader}>
        <div className={styles.batchTitle}>
          <div className={styles.titleWithHelp}>
            <h1 data-testid="import-filename">{batch.sourceFilename}</h1>
            <PageTutorial
              compact
              label={t("tutorial.label")}
              title={t("tutorial.title")}
              introduction={t("tutorial.introduction")}
              closeLabel={t("tutorial.close")}
              notesTitle={t("tutorial.notesTitle")}
              steps={tutorialSteps}
              notes={tutorialNotes}
            />
          </div>
          <p className={styles.batchMetaLine} data-testid="import-destination-line">
            <span data-testid="import-paper-name">{paperName ?? t("noPaper")}</span>
            {documentKind === "mixed" ? (
              <>
                <span aria-hidden="true">·</span>
                <span data-testid="import-document-kind">
                  {t("documentKindMixed", {
                    objective: scopeTotals.objective,
                    theory: scopeTotals.theory,
                  })}
                </span>
              </>
            ) : null}
          </p>
          <p className={styles.progressPrimary} data-testid="import-progress">
            {t("progressCompact", {
              total: batchCounts.total,
              saved: batchCounts.saved,
              ready: batchCounts.ready,
              needs: batchCounts.needs,
            })}
          </p>
          {documentKind === "mixed" && batch.sections.length ? (
            <ul className={styles.sectionProgress} data-testid="import-section-progress" aria-label={t("sectionProgressLabel")}>
              {batch.sections.map((section) => {
                const sectionItems = allItems.filter((entry) => entry.item.sectionId === section.id);
                const saved = sectionItems.filter((entry) => entry.status === "saved").length;
                const needs = sectionItems.filter((entry) => entry.status === "needs_review" || entry.status === "blocked").length;
                const ready = sectionItems.filter((entry) => entry.status === "ready").length;
                const mixedLinked = importSharesMixedPaper(batch.sections);
                const sharedTitle =
                  mixedLinked
                    ? batch.sections.find((entry) => entry.linkedPaper?.title)?.linkedPaper?.title
                      || batch.sections.find((entry) => entry.paperTitle)?.paperTitle
                      || paperName
                    : null;
                const destination =
                  section.linkedPaper?.title || section.paperTitle || sharedTitle || t("noPaper");
                return (
                  <li key={section.id} data-testid={`import-section-progress-${section.kind}`}>
                    <span>
                      {t("sectionProgressShort", {
                        kind: paperTypesT(section.kind as "objective"),
                        saved,
                        total: sectionItems.length,
                      })}
                    </span>
                    {ready > 0 || needs > 0 ? (
                      <span className={styles.sectionProgressMeta}>
                        {ready > 0 ? t("progressReady", { count: ready }) : null}
                        {ready > 0 && needs > 0 ? " · " : null}
                        {needs > 0 ? t("progressNeeds", { count: needs }) : null}
                      </span>
                    ) : null}
                    <span className={styles.sectionProgressMeta} data-testid={`import-section-destination-${section.kind}`}>
                      {destination}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : null}
          <ol className={styles.steps} aria-label={t("journey.label")}>
            {([1, 2, 3, 4] as const).map((value) => (
              <li
                key={value}
                data-current={journeyStep === value || undefined}
                data-done={journeyStep > value || undefined}
              >
                <span>{value}</span>
                {t(`guided.steps.${value}` as "guided.steps.1")}
              </li>
            ))}
          </ol>
          {missingBySection.length
            ? missingBySection.map((row) => (
                <p key={row.sectionId} className={styles.membershipWarning} role="status" data-testid={`import-membership-warning-${row.kind}`}>
                  <AlertCircle aria-hidden="true" size={14} />{" "}
                  {t("savedNotOnSectionPaper", {
                    count: row.missing,
                    kind: paperTypesT(row.kind),
                    paper: row.paperTitle ?? t("noPaper"),
                  })}
                </p>
              ))
            : membership && missingFromPaper > 0 && !sectionMemberships.length ? (
                <p className={styles.membershipWarning} role="status" data-testid="import-membership-warning">
                  <AlertCircle aria-hidden="true" size={14} /> {t("savedNotOnPaper", { count: missingFromPaper })}
                </p>
              ) : null}
        </div>
        <div className={styles.batchActions} role="toolbar" aria-label={t("batchActionsTitle")}>
          {hasObjective ? (
            <button
              type="button"
              className={cn(paperStyles.btn, paperStyles.btnSecondary)}
              disabled={busy || bulkConfirmEligibleCount === 0}
              aria-busy={pendingKind === "bulk" || undefined}
              data-testid="import-bulk-confirm"
              onClick={() => runBulkConfirm()}
            >
              {pendingKind === "bulk" && !selectedIds.length
                ? t("bulkConfirming")
                : hasTheory
                  ? t("bulkConfirmObjectiveOnly")
                  : t("bulkConfirm")}
            </button>
          ) : null}
          {awaitingExactReuseCount > 0 ? (
            <button
              type="button"
              className={cn(paperStyles.btn, paperStyles.btnSecondary)}
              disabled={busy}
              aria-busy={pendingKind === "linkExact" || undefined}
              data-testid="import-review-link-exact"
              onClick={openExactReusePreview}
            >
              {pendingKind === "linkExact" && !exactReusePreview
                ? t("exactReuseLoading")
                : t("exactReuseAction", { count: awaitingExactReuseCount })}
            </button>
          ) : null}
          {selectedIds.length ? (
            <>
              {selectedIds.some((id) => allItems.find((entry) => entry.item.id === id)?.item.itemKind !== "theory") ? (
                <button
                  type="button"
                  className={cn(paperStyles.btn, paperStyles.btnPrimary)}
                  disabled={busy}
                  data-testid="import-confirm-save-selected"
                  onClick={runConfirmAndSaveSelected}
                >
                  <Save aria-hidden="true" size={16} /> {t("confirmAndSaveSelected", { count: selectedIds.length })}
                </button>
              ) : null}
              <button
                type="button"
                className={cn(paperStyles.btn, paperStyles.btnSecondary)}
                disabled={busy || selectedReadyCount === 0 || !canBulkSave}
                data-testid="import-save-selected"
                onClick={() => requestBulkSave(selectedIds)}
              >
                <Save aria-hidden="true" size={16} />{" "}
                {selectedIds.every((id) => allItems.find((entry) => entry.item.id === id)?.item.itemKind === "theory")
                  ? t("saveSelectedTheory", { count: selectedReadyCount })
                  : t("saveSelected", { count: selectedReadyCount })}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={cn(paperStyles.btn, paperStyles.btnPrimary)}
              disabled={busy || !canBulkSave || saveActionCount === 0}
              aria-busy={pendingKind === "bulkSave" || undefined}
              data-testid="import-save-all"
              onClick={() => requestBulkSave(null)}
            >
              <Save aria-hidden="true" size={16} /> {t("saveAllReady", { count: saveActionCount })}
            </button>
          )}
          {hasObjective ? (
            <button
              type="button"
              className={cn(paperStyles.btn, paperStyles.btnSecondary)}
              disabled={busy || !canPublish}
              aria-busy={pendingKind === "publish" || undefined}
              data-testid="import-publish"
              onClick={runPublish}
            >
              {pendingKind === "publish" ? t("publishingPaper") : t("publishPaper")}
            </button>
          ) : null}
          <ActionMenu
            label={t("moreActions")}
            trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
            items={moreItems}
          />
        </div>
      </header>
      {removeOpen ? <ImportArchiveDialog batchId={batch.id} mode={batch.status === "abandoned" ? "restore" : "archive"} onClose={() => setRemoveOpen(false)} /> : null}
      <DraftResetDialog
        open={draftResetOpen}
        onClose={() => setDraftResetOpen(false)}
        onSuccess={() => {
          router.push(listHref);
          router.refresh();
        }}
        mode="import"
        batchId={batch.id}
        paperId={destinationPaperId ?? batch.examPaperId ?? undefined}
        canChoosePaperReset={Boolean(destinationPaperId ?? batch.examPaperId)}
        paperHref={paperHref}
      />
      <ConfirmDialog
        open={reparsePreview !== null}
        title={t("reparse.title")}
        description={
          reparsePreview
            ? [
                reparsePreview.ambiguous
                  ? t("reparse.ambiguous", { reason: reparsePreview.reason ?? "ambiguous" })
                  : t("reparse.summary", {
                      updateWorking: reparsePreview.updateWorking,
                      keepEdits: reparsePreview.keepEdits,
                      savedLinks: reparsePreview.savedLinks,
                      blockedPublished: reparsePreview.blockedPublished,
                      unchanged: reparsePreview.unchanged,
                      newQuestions: reparsePreview.newQuestions,
                      missingFromSource: reparsePreview.missingFromSource,
                      draftNeedsReview: reparsePreview.draftNeedsReview,
                    }),
                reparsePreview.blockedPublished > 0 ? t("reparse.blocked") : null,
                t("reparse.staleExtractorNote"),
              ]
                .filter(Boolean)
                .join("\n\n")
            : ""
        }
        cancelLabel={t("reparse.cancel")}
        confirmLabel={t("reparse.confirm")}
        pending={reparseBusy}
        testId="import-reparse-guard"
        confirmTestId="import-reparse-confirm"
        onCancel={() => setReparsePreview(null)}
        onConfirm={() => {
          if (!reparsePreview?.canApply || !reparsePreview.fingerprint) {
            setNotice(
              t(
                reparsePreview?.ambiguous
                  ? "errors.reparseAmbiguous"
                  : reparsePreview?.blockedPublished
                    ? "errors.reparseBlocked"
                    : "errors.reparseStale",
              ),
            );
            setReparsePreview(null);
            return;
          }
          const fingerprint = reparsePreview.fingerprint;
          setReparseBusy(true);
          void applyImportReparseAction(batch.id, fingerprint).then((result) => {
            setReparseBusy(false);
            setReparsePreview(null);
            if ("error" in result) {
              setNotice(t(`errors.${result.error}` as "errors.saveFailed"));
              return;
            }
            setNotice(
              t("reparse.done", {
                updated: result.updated,
                keptEdits: result.keptEdits,
                inserted: result.inserted,
                missingFlagged: result.missingFlagged,
                draftNeedsReview: result.draftNeedsReview,
              }),
            );
            router.refresh();
          });
        }}
      >
        {reparsePreview && !reparsePreview.ambiguous ? (
          <details className={styles.reparseDetails}>
            <summary>{t("reparse.viewDetails")}</summary>
            <pre>
              {t("reparse.details", {
                updateWorking: reparsePreview.updateWorking,
                keepEdits: reparsePreview.keepEdits,
                savedLinks: reparsePreview.savedLinks,
                blockedPublished: reparsePreview.blockedPublished,
                unchanged: reparsePreview.unchanged,
                newQuestions: reparsePreview.newQuestions,
                missingFromSource: reparsePreview.missingFromSource,
                draftNeedsReview: reparsePreview.draftNeedsReview,
              })}
            </pre>
          </details>
        ) : null}
      </ConfirmDialog>
      <ConfirmDialog
        open={theoryReprocessPreview !== null}
        title={t("reprocessTheory.title")}
        description={
          theoryReprocessPreview
            ? theoryReprocessPreview.ambiguous
              ? t("reprocessTheory.ambiguous")
              : [
                  t("reprocessTheory.summary", {
                    add: theoryReprocessPreview.add,
                    updateWorking: theoryReprocessPreview.updateWorking,
                    keepEdits: theoryReprocessPreview.keepEdits,
                    skipSavedProtected: theoryReprocessPreview.skipSavedProtected,
                    unchanged: theoryReprocessPreview.unchanged,
                  }),
                  t("reprocessTheory.note"),
                ].join("\n\n")
            : ""
        }
        cancelLabel={t("reprocessTheory.cancel")}
        confirmLabel={t("reprocessTheory.confirm")}
        pending={theoryReprocessBusy}
        testId="import-reprocess-theory-guard"
        confirmTestId="import-reprocess-theory-confirm"
        onCancel={() => setTheoryReprocessPreview(null)}
        onConfirm={() => {
          if (!theoryReprocessPreview?.canApply || !theoryReprocessPreview.fingerprint) {
            setNotice(t(theoryReprocessPreview?.ambiguous ? "errors.reparseAmbiguous" : "errors.reparseStale"));
            setTheoryReprocessPreview(null);
            return;
          }
          const fingerprint = theoryReprocessPreview.fingerprint;
          setTheoryReprocessBusy(true);
          void applyReprocessTheoryAction(batch.id, fingerprint).then((result) => {
            setTheoryReprocessBusy(false);
            setTheoryReprocessPreview(null);
            if ("error" in result) {
              setNotice(t(`errors.${result.error}` as "errors.saveFailed"));
              return;
            }
            setNotice(
              t("reprocessTheory.done", {
                add: result.add,
                updateWorking: result.updateWorking,
                keepEdits: result.keepEdits,
                skipSavedProtected: result.skipSavedProtected,
                unchanged: result.unchanged,
              }),
            );
            router.refresh();
          });
        }}
      />
      {showPaperBar ? (
        <div className={styles.paperBar} data-testid="import-paper-bar">
          {batch.sections.length ? (
            <ImportSections
              batchId={batch.id}
              documentKind={documentKind}
              destinationPreference={batch.destinationModePreference}
              requestedSession={batch.requestedSession ?? null}
              sections={batch.sections}
              items={allItems.map(({ item }) => item)}
              papers={papers}
              subjects={subjects}
              onChanged={(error) => {
                setNotice(error ? t(`errors.${error}` as "errors.saveFailed") : t("paperAttached"));
                router.refresh();
              }}
            />
          ) : null}
          {!batch.sections.length && batch.examPaperId && !needsPaperLink ? (
            <div className={styles.linkedPaperRow}>
              <p className={styles.metaLine}>
                <span>{t("linkedPaper")} {linkedPaperRichLabel ?? paperName ?? t("linkedPaperUntitled")}</span>
                {paperHref ? (
                  <Link href={paperHref} className={styles.metaLink}>{t("openPaper")}</Link>
                ) : null}
              </p>
              <details className={styles.changePaper}>
                <summary>{t("changePaper")}</summary>
                <PaperAttach
                  batchId={batch.id}
                  papers={papers}
                  subjects={subjects}
                  linkedPaperId={batch.examPaperId}
                  typeLabel={(type) => (type ? paperTypesT(type as "objective") : "")}
                  onAttached={() => setNotice(t("paperAttached"))}
                />
              </details>
            </div>
          ) : null}
          {needsPaperLink || (hasObjective && !answersOnly && !batch.examPaperId && !batch.sections.length) ? (
            <div className={styles.paperBarActions} data-testid="import-paper-actions">
              {needsPaperLink ? (
                <PaperAttach
                  batchId={batch.id}
                  papers={papers}
                  subjects={subjects}
                  linkedPaperId={batch.examPaperId}
                  typeLabel={(type) => (type ? paperTypesT(type as "objective") : "")}
                  onAttached={() => setNotice(t("paperAttached"))}
                />
              ) : null}
              {hasObjective && !answersOnly ? <AttachAnswersForm matchBatchId={batch.id} compact /> : null}
            </div>
          ) : hasObjective && !answersOnly && !batch.sections.length ? (
            <AttachAnswersForm matchBatchId={batch.id} compact />
          ) : hasObjective && !answersOnly ? (
            <div className={styles.paperBarActions}>
              <AttachAnswersForm matchBatchId={batch.id} compact />
            </div>
          ) : null}
          {linkedPapersMissingDuration.length ? (
            <div className={cn(common.banner, common.bannerWarning)} role="status" data-testid="import-duration-required">
              <strong>{t("durationRequiredTitle")}</strong>
              <p>{t("durationRequiredBody")}</p>
              <ul className={styles.durationLinks}>
                {linkedPapersMissingDuration.map((paper) => (
                  <li key={paper.id}>
                    <Link href={`${adminRoutes.examPapers}/${paper.id}?tab=details&edit=1#durationMinutes`} className={styles.metaLink}>
                      {t("addTimeAllowed", { label: paper.label })}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {contentKindMismatch ? (
            <div className={cn(common.banner, common.bannerWarning)} role="alert" data-testid="import-content-kind-mismatch">
              <strong>{t("contentKindMismatch.title")}</strong>
              <p>
                {t("contentKindMismatch.body", {
                  declared: declaredContentKind ? paperTypesT(declaredContentKind as "objective") : t("notSet"),
                  detected: detectedContentKind ? paperTypesT(detectedContentKind as "objective") : t("notSet"),
                })}
              </p>
            </div>
          ) : null}
          {paperTypeConflict !== "none" ? (
            <p className={cn(common.banner, common.bannerWarning)} role="alert" data-testid="import-paper-type-conflict">
              {t(`paperTypeConflict.${paperTypeConflict}`, {
                documentKind: documentKind ? paperTypesT(documentKind as "objective") : t("notSet"),
                paperType: linkedPaper?.paperType ? paperTypesT(linkedPaper.paperType as "objective") : t("notSet"),
              })}
            </p>
          ) : null}
        </div>
      ) : null}

      {bulkProgress ? (
        <div className={styles.bulkStatus} role="status" aria-live="polite" data-testid="import-bulk-progress">
          <span>{t("bulkSavingProgress", { done: bulkProgress.done, total: bulkProgress.total })}</span>
          <progress max={bulkProgress.total} value={bulkProgress.done} aria-hidden="true" />
        </div>
      ) : null}
      {bulkReport && !bulkProgress ? (
        <BulkReportPanel
          report={bulkReport}
          busy={busy}
          bankHref={(() => {
            const subjectId = papers.find((paper) => paper.id === batch.examPaperId)?.subjectId ?? "";
            return subjectId
              ? `${adminRoutes.questions}?${questionFilterQuery({ q: "", subjectId, topicId: "", examPaperId: "", year: "", type: "", status: "", page: 1 })}`
              : adminRoutes.questions;
          })()}
          paperHref={paperHref}
          listHref={listHref}
          onRetry={() => {
            const retryable = bulkReport.failed.filter((failure) => failure.error !== "paperLink");
            if (retryable.length) requestBulkSave(retryable.map((failure) => failure.itemId));
          }}
          onReviewExisting={() => {
            if (awaitingExactReuseCount > 0) openExactReusePreview();
            else {
              const first = bulkReport.failed[0]?.itemId;
              if (first) openIssueItem(first);
            }
          }}
          onOpen={openIssueItem}
          onDismiss={() => setBulkReport(null)}
          t={t}
        />
      ) : null}
      {publishIssues?.length ? (
        <PublishSummary
          ref={summaryRef}
          issues={publishIssues}
          entries={allItems}
          busy={busy}
          readyCount={readyItems.length}
          canSave={Boolean(batch.examPaperId) && paperTypeConflict === "none"}
          paperHref={paperHref}
          onSaveReady={() => requestBulkSave(null)}
          onReview={() => {
            const first = listFor("needs_review", "")[0]?.item.id ?? null;
            setFilter("needs_review");
            setSearch("");
            requestNavigate(first);
          }}
          onOpen={openIssueItem}
          onDismiss={() => setPublishIssues(null)}
          t={t}
        />
      ) : null}

      {notice ? <p className={cn(common.banner, common.bannerInfo)} role="status" data-testid="import-notice">{notice}</p> : null}

      <ConfirmDialog
        open={bulkGuard !== null}
        title={t("unsavedTitle")}
        description={t("bulkUnsaved", { number: current ? itemNumber(current) : "" })}
        cancelLabel={t("unsavedCancel")}
        confirmLabel={t("bulkUnsavedSave")}
        pending={busy}
        testId="import-bulk-guard"
        confirmTestId="import-bulk-guard-save"
        onCancel={() => setBulkGuard(null)}
        onConfirm={() => {
          pendingBulkRef.current = bulkGuard;
          saveCurrentRef.current?.();
        }}
      />

      <ConfirmDialog
        open={navGuard !== null}
        title={t("unsavedTitle")}
        description={t("unsavedNavigate")}
        cancelLabel={t("unsavedCancel")}
        confirmLabel={t("unsavedSave")}
        pending={busy}
        testId="import-nav-guard"
        alternative={{
          label: t("unsavedDiscard"),
          testId: "import-nav-guard-discard",
          onSelect: () => {
            if (!navGuard) return;
            dirtyRef.current = false;
            setSelectedId(navGuard.targetId);
            setNavGuard(null);
          },
        }}
        onCancel={() => setNavGuard(null)}
        onConfirm={() => {
          if (!navGuard) return;
          pendingNavRef.current = navGuard.targetId;
          saveCurrentRef.current?.();
        }}
      />

      <div className={styles.navMobile}>
        <button
          type="button"
          className={cn(paperStyles.btn, paperStyles.btnSecondary, styles.navToggle)}
          data-testid="import-nav-toggle"
          aria-expanded={navOpen}
          onClick={() => setNavOpen((open) => !open)}
        >
          {navOpen ? t("hideQuestionNavigator") : t("showQuestionNavigator", { count: items.length })}
        </button>
        <AdminSelect
          id="import-mobile-picker"
          labelId="import-mobile-picker-label"
          value={current?.id ?? ""}
          onChange={(value) => requestNavigate(value || null)}
          options={[
            ...(current && position < 0 ? [selectedEntry!] : []),
            ...items,
          ].map(({ item, status, display }) => ({
            value: item.id,
            label: t("mobilePickerOption", { number: itemNumber(item), status: t(`statuses.${item.itemKind === "theory" ? display : status}`) }),
          }))}
        />
      </div>

      <ConfirmDialog
        open={exactReusePreview !== null}
        title={t("exactReuseTitle")}
        description={t("exactReuseDescription", { count: exactReusePreview?.matches.length ?? 0 })}
        cancelLabel={t("unsavedCancel")}
        confirmLabel={t("exactReuseConfirm", { count: exactReusePreview?.matches.length ?? 0 })}
        pending={pendingKind === "linkExact"}
        testId="import-exact-reuse-dialog"
        confirmTestId="import-exact-reuse-confirm"
        onCancel={() => setExactReusePreview(null)}
        onConfirm={confirmExactReuse}
      >
        {exactReusePreview ? (
          <div className={styles.exactReuseBody}>
            <p className={styles.hint}>{t("exactReuseChecks")}</p>
            <ul className={styles.exactReuseList} data-testid="import-exact-reuse-list">
              {exactReusePreview.matches.slice(0, 40).map((row) => (
                <li key={row.itemId}>
                  <strong>{t("exactReuseRow", { number: row.sourceNumber ?? "–", answer: row.correctLabel ?? "–" })}</strong>
                  <span>{row.stemPreview}</span>
                  {row.alreadyOnLinkedPaper ? <em>{t("exactReuseAlreadyOnPaper")}</em> : null}
                </li>
              ))}
            </ul>
            {exactReusePreview.matches.length > 40 ? (
              <p className={styles.hint}>{t("exactReuseMore", { count: exactReusePreview.matches.length - 40 })}</p>
            ) : null}
            {exactReusePreview.rejected.filter((row) => row.reason !== "saved").length ? (
              <p className={styles.hint} data-testid="import-exact-reuse-skipped">
                {t("exactReuseSkipped", {
                  count: exactReusePreview.rejected.filter((row) => row.reason !== "saved").length,
                })}
              </p>
            ) : null}
          </div>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmScopePrompt !== null}
        title={t("confirmScopeTitle")}
        description={
          confirmScopePrompt
            ? t("confirmScopeDescription", {
                visible: confirmScopePrompt.visibleIds.length,
                hidden: confirmScopePrompt.hiddenCount,
                total: confirmScopePrompt.allIds.length,
              })
            : ""
        }
        confirmLabel={
          confirmScopePrompt
            ? t("confirmScopeVisibleOnly", { count: confirmScopePrompt.visibleIds.length })
            : ""
        }
        cancelLabel={t("unsavedCancel")}
        onCancel={() => setConfirmScopePrompt(null)}
        onConfirm={() => {
          if (confirmScopePrompt?.visibleIds.length) executeConfirmAndSave(confirmScopePrompt.visibleIds);
          else setConfirmScopePrompt(null);
        }}
      >
        {confirmScopePrompt ? (
          <div className={styles.scopeExtraAction}>
            <button
              type="button"
              className={cn(paperStyles.btn, paperStyles.btnSecondary)}
              disabled={busy}
              data-testid="import-confirm-scope-all"
              onClick={() => executeConfirmAndSave(confirmScopePrompt.allIds)}
            >
              {t("confirmScopeAllSelected", { count: confirmScopePrompt.allIds.length })}
            </button>
          </div>
        ) : null}
      </ConfirmDialog>
      <div className={styles.layout}>
        <aside className={styles.sidebar} data-open={navOpen || undefined}>
          <div className={styles.sidebarTools}>{questionFilters}</div>
          <div className={styles.selectionBar} data-testid="import-selection-bar">
            <button
              type="button"
              className={styles.selectionAction}
              disabled={!eligibleInFilter.length}
              onClick={() => {
                setSelectedIds(allEligibleInFilterSelected ? [] : eligibleInFilter.map((entry) => entry.item.id));
              }}
            >
              {t("selectAllEligible", { count: eligibleInFilter.length })}
            </button>
            {filter === "needs_review" ? (
              <button
                type="button"
                className={styles.selectionAction}
                disabled={!items.length}
                data-testid="import-select-all-needs"
                onClick={() => {
                  const filteredIds = items.map((entry) => entry.item.id);
                  const allSelected =
                    filteredIds.length > 0 &&
                    selectedIds.length === filteredIds.length &&
                    filteredIds.every((id) => selectedIds.includes(id));
                  setSelectedIds(allSelected ? [] : filteredIds);
                }}
              >
                {t("selectAllNeedingAttention", { count: items.length })}
              </button>
            ) : null}
            {selectedIds.length ? (
              <button type="button" className={styles.selectionAction} onClick={() => setSelectedIds([])}>{t("clearSelection")}</button>
            ) : null}
            <span className={styles.selectionCount}>
              {t("selectedCount", { count: selectedIds.length })}
              {(() => {
                const visibleIds = new Set(items.map((entry) => entry.item.id));
                const hidden = selectedIds.filter((id) => !visibleIds.has(id)).length;
                return hidden > 0 ? (
                  <span className={styles.selectionHidden} data-testid="import-selection-hidden">
                    {" "}
                    · {t("selectedHiddenByFilter", { count: hidden })}
                  </span>
                ) : null;
              })()}
            </span>
          </div>
          {selectedTheory.length ? (
            <div className={styles.theoryBulk}>
              <div>
                <button type="button" className={paperStyles.btn} disabled={busy || !selectedTheory.length} onClick={() => runTheoryBulk("suggestions")}>{t("bulkApproveSuggestions")}</button>
                <button type="button" className={paperStyles.btn} disabled={busy || !selectedTheory.length} onClick={() => runTheoryBulk("save")}>{t("saveSelectedTheory", { count: selectedTheory.length })}</button>
              </div>
              {theoryBulk ? (
                <p role="status">
                  {t(theoryBulk.mode === "save" ? "bulkSavedResult" : "bulkApprovedResult", { completed: theoryBulk.completed, skipped: theoryBulk.skipped.length })}
                </p>
              ) : null}
              {theoryBulk?.skipped.length ? (
                <ul>
                  {theoryBulk.skipped.map((skip) => (
                    <li key={`${skip.itemId}-${skip.reason}`}>
                      {t("bulkSkipLine", { number: skip.sourceNumber ?? "–", reason: t(`bulkSkip.${skip.reason}`) })}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
          <ol className={styles.itemList} ref={itemListRef} aria-label={t("questionList")}>
            {groupedList.map((group) => (
              <li key={group.key} className={styles.itemGroup}>
                {group.label ? (
                  <p className={styles.itemGroupLabel} data-testid={`import-theory-group-${group.key}`}>
                    {t("theorySectionGroup", { label: group.label })}
                  </p>
                ) : null}
                <ol className={styles.itemGroupList}>
                  {group.entries.map(({ item, status, display }) => {
                    const badge = item.itemKind === "theory" ? display : status;
                    const identity = formatItemIdentity(item, t, batch.sections);
                    const reuse = reuseStateLabel({
                      reviewState: item.reviewState,
                      savedQuestionId: item.savedQuestionId,
                      duplicateDecision: item.duplicateDecision,
                      hasExactMatch: item.duplicateMatches.some((match) => match.kind === "exact" && match.targetType === "bank_question"),
                    });
                    return (
                      <li key={item.id} className={styles.itemRow} data-item-id={item.id}>
                        <input
                          type="checkbox"
                          className={styles.itemCheck}
                          checked={selectedIds.includes(item.id)}
                          aria-label={identity}
                          onChange={() => toggleSelected(item.id)}
                        />
                        <button
                          type="button"
                          className={styles.itemButton}
                          data-active={current?.id === item.id || undefined}
                          aria-current={current?.id === item.id || undefined}
                          data-testid={`import-item-${item.itemKind === "theory" ? "theory" : "objective"}-${itemNumber(item)}`}
                          data-identity={identity}
                          onClick={() => requestNavigate(item.id)}
                        >
                          <span className={styles.itemNumber}>{identity}</span>
                          <span className={styles.statusTag} data-status={badge} data-kind={item.itemKind === "theory" ? "theory" : undefined}>{t(`statuses.${badge}`)}</span>
                          <span className={styles.itemPreview}>{itemPreview(item)}</span>
                          {status === "saved" ? <span className={styles.changesTag}>{t("savedToBankTag")}</span> : null}
                          {status === "needs_review" && item.heldForReview ? <span className={styles.changesTag}>{t("changesSavedTag")}</span> : null}
                          {reuse === "awaiting_reuse" ? <span className={styles.changesTag}>{t("awaitingReuseTag")}</span> : null}
                          {status === "needs_review" && item.paperNumberOccupancy && !item.paperNumberOccupancy.contentMatch && item.duplicateDecision !== "link_existing" && item.duplicateDecision !== "new" ? (
                            <span className={styles.changesTag} data-testid="import-number-occupied">{t("numberOccupiedTag")}</span>
                          ) : null}
                        </button>
                      </li>
                    );
                  })}
                </ol>
              </li>
            ))}
          </ol>
        </aside>

        <div className={styles.editorPane} ref={editorPaneRef}>
          {current?.itemKind === "theory" ? (
            <TheoryReview
              key={current.id}
              batchId={batch.id}
              item={current}
              sections={batch.sections}
              reviewerNames={batch.reviewerNames}
              sectionLinked={Boolean(batch.sections.find((section) => section.id === current.sectionId)?.examPaperId)}
              getUpdatedAt={() => stampFor(current.id)}
              adoptVersion={(updatedAt) => mergeStamp(current.id, updatedAt)}
              onSaved={(result) => {
                mergeStamp(current.id, result.updatedAt);
                if (result.reviewState === "saved" || result.reviewState === "approved" || result.resolvedWarnings) {
                  setOverrides((previous) => ({
                    ...previous,
                    [current.id]: {
                      updatedAt: result.updatedAt,
                      reviewState:
                        result.reviewState === "saved"
                          ? "saved"
                          : result.reviewState === "approved"
                            ? "approved"
                            : previous[current.id]?.reviewState ?? current.reviewState,
                      savedQuestionId: result.savedQuestionId ?? previous[current.id]?.savedQuestionId ?? current.savedQuestionId,
                      resolvedWarnings: result.resolvedWarnings ?? previous[current.id]?.resolvedWarnings ?? current.resolvedWarnings,
                    },
                  }));
                }
                router.refresh();
              }}
              onSuggestionApproved={(stableKey, revision) => {
                setApprovalPatches((previous) => ({
                  ...previous,
                  [current.id]: { ...(previous[current.id] ?? {}), [stableKey]: { by: "", at: "", revision } },
                }));
              }}
              onContinue={() => { if (nextId) requestNavigate(nextId); }}
              onDirtyChange={(dirty) => { dirtyRef.current = dirty; setEditorDirty(dirty); }}
              registerSave={(fn) => { saveCurrentRef.current = fn; }}
              siblings={workspaceItems}
            />
          ) : current ? (
            <ReviewPanel
              key={current.id}
              batchId={batch.id}
              item={current}
              siblings={workspaceItems}
              sections={batch.sections}
              sectionLinked={Boolean(linkedPaperId(batch, current))}
              itemUpdatedAt={itemTimestamps[current.id] ?? current.updatedAt}
              getUpdatedAt={() => stampFor(current.id)}
              adoptVersion={(updatedAt) => mergeStamp(current.id, updatedAt)}
              topics={topics}
              onSave={runItemUpdate}
              pendingKind={pendingKind}
              locked={pendingKind === "bulkSave"}
              canPrevious={previousId != null}
              canNext={nextId != null}
              onPrevious={() => requestNavigate(previousId)}
              onNext={() => requestNavigate(nextId)}
              onDirtyChange={(dirty) => {
                dirtyRef.current = dirty;
                setEditorDirty(dirty);
              }}
              registerSave={(fn) => {
                saveCurrentRef.current = fn;
              }}
              onUnsupportedResolved={(result) => {
                mergeStamp(current.id, result.updatedAt);
                setOverrides((previous) => ({
                  ...previous,
                  [current.id]: {
                    updatedAt: result.updatedAt,
                    reviewState: previous[current.id]?.reviewState ?? current.reviewState,
                    savedQuestionId: previous[current.id]?.savedQuestionId ?? current.savedQuestionId,
                    resolvedWarnings: result.resolvedWarnings,
                  },
                }));
                if (result.reassignedToItemId) router.refresh();
              }}
              t={t}
              onItemRemoved={(removedId) => {
                const visible = listFor(filter, search, reviewScope).map((entry) => entry.item.id);
                const position = visible.indexOf(removedId);
                const nextId =
                  position >= 0
                    ? (visible[position + 1] ?? visible[position - 1] ?? null)
                    : (visible[0] ?? null);
                setRemovedItemIds((previous) => new Set(previous).add(removedId));
                setSelectedId(nextId);
                setNotice(t("questionRemovedFromImport"));
              }}
            />
          ) : <p className={styles.hint}>{t("emptyFilter")}</p>}
        </div>
      </div>
    </div>
  );
}

type Translate = ReturnType<typeof useTranslations<"admin.import">>;

function QuestionButtons({ ids, entries, onOpen, t }: { ids: string[]; entries: Map<string, ImportBatchItemRecord>; onOpen: (itemId: string) => void; t: Translate }) {
  return (
    <span className={styles.issueRefs}>
      {ids.map((id) => {
        const item = entries.get(id);
        if (!item) return null;
        return (
          <button key={id} type="button" className={styles.issueRef} onClick={() => onOpen(id)} aria-label={t("openQuestion", { number: itemNumber(item) })}>
            Q{itemNumber(item)}
          </button>
        );
      })}
    </span>
  );
}

function BulkReportPanel({
  report,
  busy,
  bankHref,
  paperHref,
  listHref,
  onRetry,
  onReviewExisting,
  onOpen,
  onDismiss,
  t,
}: {
  report: BulkReport;
  busy: boolean;
  bankHref: string;
  paperHref?: string;
  listHref: string;
  onRetry: () => void;
  onReviewExisting: () => void;
  onOpen: (itemId: string) => void;
  onDismiss: () => void;
  t: Translate;
}) {
  const failed = report.failed.length;
  const paperLinkFailed = report.failed.filter((failure) => failure.error === "paperLink");
  const retryableFailed = report.failed.filter((failure) => failure.error !== "paperLink");
  const showAfterSave = report.saved > 0;
  return (
    <section className={cn(styles.summary, failed ? styles.summaryWarn : undefined)} role="status" aria-live="polite" data-testid="import-bulk-report">
      <div className={styles.summaryHead}>
        <p className={styles.summaryTitle}>{failed ? t("bulkReportPartial") : t("bulkReportDone")}</p>
        <button type="button" className={paperStyles.iconButton} aria-label={t("dismiss")} onClick={onDismiss}>
          <X aria-hidden="true" size={16} />
        </button>
      </div>
      <ul className={styles.summaryStats}>
        <li data-testid="bulk-newly-saved">{t("bulkNewlySaved", { count: report.saved })}</li>
        <li data-testid="bulk-already-saved">{t("bulkAlreadySaved", { count: report.alreadySaved })}</li>
        <li data-testid="bulk-needs-review">{t("bulkNeedsReview", { count: report.needsReview })}</li>
        <li data-testid="bulk-failed">{t("bulkFailed", { count: failed })}</li>
      </ul>
      {showAfterSave ? (
        <div className={styles.afterSaveLinks}>
          <Link href={bankHref} className={cn(paperStyles.btn, paperStyles.btnSecondary)}>
            {t("afterSave.viewQuestions")}
          </Link>
          {paperHref ? (
            <Link href={paperHref} className={cn(paperStyles.btn, paperStyles.btnSecondary)}>
              {t("afterSave.openPaper")}
            </Link>
          ) : null}
          <Link href={listHref} className={cn(paperStyles.btn, paperStyles.btnSecondary)}>
            {t("afterSave.importAnother")}
          </Link>
        </div>
      ) : null}
      {failed ? (
        <>
          <ul className={styles.summaryList}>
            {report.failed.map((failure) => (
              <li key={failure.itemId}>
                <button type="button" className={styles.issueRef} onClick={() => onOpen(failure.itemId)}>Q{failure.number}</button>
                <span>
                  {failure.error === "paperLink"
                    ? t("numberOccupiedNeedsAttention")
                    : t(`bulkErrors.${failure.error}` as "bulkErrors.saveFailed")}
                </span>
              </li>
            ))}
          </ul>
          <div className={styles.afterSaveLinks}>
            {paperLinkFailed.length ? (
              <button type="button" className={cn(paperStyles.btn, paperStyles.btnPrimary)} disabled={busy} data-testid="import-review-existing" onClick={onReviewExisting}>
                {t("reviewExistingQuestion")}
              </button>
            ) : null}
            {retryableFailed.length ? (
              <button type="button" className={cn(paperStyles.btn, paperStyles.btnSecondary)} disabled={busy} data-testid="import-retry-failed" onClick={onRetry}>
                {t("retryFailed", { count: retryableFailed.length })}
              </button>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}

type PublishSummaryProps = {
  issues: PublishIssue[];
  entries: { item: ImportBatchItemRecord; status: ImportUiStatus | "blocked" }[];
  busy: boolean;
  readyCount: number;
  canSave: boolean;
  paperHref?: string;
  onSaveReady: () => void;
  onReview: () => void;
  onOpen: (itemId: string) => void;
  onDismiss: () => void;
  t: Translate;
  ref: Ref<HTMLElement>;
};

/** Groups the publish function's per-question issues by their real cause, using the current item states. */
function PublishSummary({ issues, entries, busy, readyCount, canSave, paperHref, onSaveReady, onReview, onOpen, onDismiss, t, ref }: PublishSummaryProps) {
  const publicationT = useTranslations("admin.examPapers");
  const byNumber = new Map(entries.map((entry) => [itemNumber(entry.item), entry]));
  const byId = new Map(entries.map((entry) => [entry.item.id, entry.item]));
  const groups = new Map<IssueGroupKey, string[]>();
  const paperIssues: PublishIssue[] = [];
  for (const issue of issues) {
    if (issue.itemId && issue.batchId) continue;
    const code = issue.code as (typeof ITEM_ISSUE_CODES)[number];
    if (!ITEM_ISSUE_CODES.includes(code) || issue.number == null) {
      paperIssues.push(issue);
      continue;
    }
    const entry = byNumber.get(issue.number);
    if (!entry || (entry.status === "saved" && code === "needs_review")) continue;
    const key: IssueGroupKey = code === "needs_review" && entry.status === "ready" ? "unsaved_ready" : code;
    groups.set(key, [...(groups.get(key) ?? []), entry.item.id]);
  }
  const importIssues = issues.filter((issue) => issue.itemId && issue.batchId && issue.kind && issue.reason);
  const ordered = (["unsaved_ready", "needs_review", "unconfirmed", "explanation", "not_publishable"] as const).filter((key) => groups.has(key));
  const detailCount = ordered.reduce((sum, key) => sum + groups.get(key)!.length, 0);
  const paperText = (issue: PublishIssue) =>
    issue.code === "count"
      ? t("publishCount", { expected: issue.expected ?? 0, actual: issue.actual ?? 0 })
      : t(`publishIssues.${issue.code}` as "publishIssues.not_ready");

  return (
    <section ref={ref} tabIndex={-1} className={cn(styles.summary, styles.summaryWarn)} aria-labelledby="import-publish-summary-title" data-testid="import-publish-summary">
      <div className={styles.summaryHead}>
        <p id="import-publish-summary-title" className={styles.summaryTitle} role="alert">
          <AlertCircle aria-hidden="true" size={16} /> {t("publishBlocked")}
        </p>
        <button type="button" className={paperStyles.iconButton} aria-label={t("dismiss")} onClick={onDismiss}>
          <X aria-hidden="true" size={16} />
        </button>
      </div>
      <ul className={styles.summaryList}>
        {importIssues.length ? (
          <li data-testid="publish-import-problems">
            <span>{publicationT("importProblemsCheck", { count: importIssues.length })}</span>
            {paperHref ? <Link className={cn(paperStyles.btn, paperStyles.btnSecondary, styles.summaryAction)} href={`${paperHref}?tab=questions&memberFilter=attention#import-problems`}>{publicationT("resolveImports")}</Link> : null}
          </li>
        ) : null}
        {ordered.map((key) => {
          const count = groups.get(key)!.length;
          return (
            <li key={key} data-testid={`publish-group-${key}`}>
              <span>{t(`publishGroups.${key}`, { count })}</span>
              {key === "unsaved_ready" && canSave && readyCount > 0 ? (
                <button type="button" className={cn(paperStyles.btn, paperStyles.btnSecondary, styles.summaryAction)} disabled={busy} onClick={onSaveReady}>
                  {t("saveAllReady", { count: readyCount })}
                </button>
              ) : key === "needs_review" ? (
                <button type="button" className={cn(paperStyles.btn, paperStyles.btnSecondary, styles.summaryAction)} disabled={busy} onClick={onReview}>
                  {t("reviewIssues")}
                </button>
              ) : null}
            </li>
          );
        })}
        {paperIssues.map((issue, issueIndex) => (
          <li key={`${issue.code}-${issueIndex}`} data-testid={`publish-paper-${issue.code}`}>
            <span>{paperText(issue)}</span>
            {paperHref && issue.code !== "count" && issue.code !== "permission" && issue.code !== "already_published" ? (
              <Link href={paperHref} className={cn(paperStyles.btn, paperStyles.btnSecondary, styles.summaryAction)}>{t("openPaper")}</Link>
            ) : null}
          </li>
        ))}
      </ul>
      {detailCount ? (
        <details className={styles.summaryDetails}>
          <summary>{t("publishDetails", { count: detailCount })}</summary>
          <ul className={styles.summaryList}>
            {ordered.map((key) => (
              <li key={key} className={styles.summaryDetailRow}>
                <span className={styles.summaryDetailLabel}>{t(`publishGroupLabels.${key}`)}</span>
                <QuestionButtons ids={groups.get(key)!} entries={byId} onOpen={onOpen} t={t} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function paperRichLabel(
  paper: PaperOption,
  subjects: ImportSubjectOption[],
  typeLabel: (type: string | null) => string,
  sessionLabel?: (session: string | null | undefined) => string,
) {
  const subject = subjects.find((entry) => entry.id === paper.subjectId)?.name ?? "";
  const year = paper.year != null ? String(paper.year) : "";
  const session = sessionLabel?.(paper.session) || "";
  const type = paper.paperType ? typeLabel(paper.paperType) : "";
  const rich = [subject, year, session, type].filter(Boolean).join(" · ");
  return rich || paper.title;
}

function PaperAttach({
  batchId,
  papers,
  subjects,
  linkedPaperId,
  typeLabel,
  onAttached,
}: {
  batchId: string;
  papers: PaperOption[];
  subjects: ImportSubjectOption[];
  linkedPaperId: string | null;
  typeLabel: (type: string | null) => string;
  onAttached: () => void;
}) {
  const t = useTranslations("admin.import");
  const sessionsT = useTranslations("admin.examPapers.sessions");
  return (
    <form action={async (formData) => { await attachImportPaperAction(formData); onAttached(); }} className={styles.attachForm}>
      <input type="hidden" name="batchId" value={batchId} />
      <label className={styles.paperBarSelect}>
        <span className={common.label}>{linkedPaperId ? t("choosePaper") : t("choosePaper")}</span>
        <AdminSelectField
          id="import-paper"
          labelId="import-paper-label"
          name="examPaperId"
          defaultValue={linkedPaperId ?? ""}
          options={[
            { value: "", label: t("choosePaperPlaceholder") },
            ...papers.map((paper) => ({
              value: paper.id,
              label: paperRichLabel(paper, subjects, typeLabel, (session) => {
                const key = parseExamPaperSession(session);
                return key ? sessionsT(key) : "";
              }),
            })),
          ]}
        />
        <span className={styles.hint}>{t("linkedPaperLabel")}</span>
      </label>
      <button type="submit" className={common.buttonSecondary}>{t("attachPaper")}</button>
    </form>
  );
}

function ReviewPanel({
  batchId,
  item,
  siblings = [],
  sections,
  sectionLinked,
  itemUpdatedAt,
  getUpdatedAt,
  adoptVersion,
  topics,
  onSave,
  pendingKind,
  locked,
  canPrevious,
  canNext,
  onPrevious,
  onNext,
  onDirtyChange,
  registerSave,
  onUnsupportedResolved,
  onItemRemoved,
  t,
}: {
  batchId: string;
  item: ImportBatchItemRecord;
  siblings?: ImportBatchItemRecord[];
  sections: ImportBatchRecord["sections"];
  sectionLinked: boolean;
  itemUpdatedAt: string;
  getUpdatedAt: () => string;
  adoptVersion: (updatedAt: string) => void;
  topics: TopicOption[];
  onSave: (formData: FormData, kind: PendingKind, hooks?: SaveHooks) => void;
  pendingKind: PendingKind;
  /** Bulk save is writing stored copies; edits now would be made against a version about to change. */
  locked: boolean;
  canPrevious: boolean;
  canNext: boolean;
  onPrevious: () => void;
  onNext: () => void;
  onDirtyChange: (dirty: boolean) => void;
  registerSave: (fn: (() => void) | null) => void;
  onUnsupportedResolved?: (result: {
    updatedAt: string;
    resolvedWarnings: string[];
    reassignedToItemId?: string;
  }) => void;
  onItemRemoved?: (itemId: string) => void;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  const router = useRouter();
  const [working, setWorking] = useState(item.working);
  const [baseline, setBaseline] = useState(() => workingSnapshot(item.working));
  const [localError, setLocalError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<"answer" | "warning" | "save" | "duplicate" | null>(null);
  const [skipPrompt, setSkipPrompt] = useState(false);
  const [skipReason, setSkipReason] = useState("");
  const [confirmReviewOpen, setConfirmReviewOpen] = useState(false);
  const [confirmReviewAck, setConfirmReviewAck] = useState(false);
  const [linkPaperPrompt, setLinkPaperPrompt] = useState(false);
  const [explanationExpanded, setExplanationExpanded] = useState(false);
  const dirtyNow = useRef(false);
  const seenItem = useRef(item.id);
  const acceptedAt = useRef(item.updatedAt);
  const [confirmChecked, setConfirmChecked] = useState(item.answerConfirmed);
  const [acknowledged, setAcknowledged] = useState<string[]>(item.resolvedWarnings);
  const [duplicateDecision, setDuplicateDecision] = useState(item.duplicateDecision);
  const [linkedQuestionId, setLinkedQuestionId] = useState(item.linkedQuestionId);
  const [protectedEdit, setProtectedEdit] = useState(false);
  const [reopened, setReopened] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<{ updatedAt: string; explanation: string; answerLabel: string; working: ImportWorking; answerConfirmed: boolean } | null>(null);
  const status = importUiStatus(item);
  const busy = pendingKind !== null;
  const extractedLabel = (item.extracted.answer?.label ?? "").trim().toUpperCase();
  const selectedLabel = (working.correctOptionLabel ?? "").trim().toUpperCase();
  /** Selection differs from extraction — still requires an explicit confirm tick. */
  const selectionDiffersFromExtracted = selectedLabel !== "" && selectedLabel !== extractedLabel;
  const dirty = workingSnapshot(working) !== baseline;
  const selectedMatches = working.options.filter(
    (option) => option.label.trim().toUpperCase() === (working.correctOptionLabel ?? "").trim().toUpperCase(),
  );
  const selected = selectedMatches.length === 1 ? selectedMatches[0] : null;
  const ambiguousOptions = working.options.some(
    (option, _index, all) =>
      all.filter((row) => row.label.trim().toUpperCase() === option.label.trim().toUpperCase()).length !== 1,
  );
  useEffect(() => {
    dirtyNow.current = dirty;
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    const order = compareImportStamps(item.updatedAt, acceptedAt.current);
    if (seenItem.current !== item.id) {
      seenItem.current = item.id;
      acceptedAt.current = item.updatedAt;
      setWorking(item.working);
      setBaseline(workingSnapshot(item.working));
      setConfirmChecked(item.answerConfirmed);
      setAcknowledged(item.resolvedWarnings);
      setDuplicateDecision(item.duplicateDecision);
      setLinkedQuestionId(item.linkedQuestionId);
      setProtectedEdit(false);
      setReopened(false);
      setLocalError(null);
      setFieldError(null);
      setConflict(false);
      setLatest(null);
      setSkipPrompt(false);
      setConfirmReviewOpen(false);
      setConfirmReviewAck(false);
      setLinkPaperPrompt(false);
      return;
    }
    if (order != null && order < 0) return;
    if (!dirtyNow.current) {
      acceptedAt.current = item.updatedAt;
      setWorking(item.working);
      setBaseline(workingSnapshot(item.working));
      setConfirmChecked(item.answerConfirmed);
      setAcknowledged(item.resolvedWarnings);
      setDuplicateDecision(item.duplicateDecision);
      setLinkedQuestionId(item.linkedQuestionId);
    }
  }, [item.id, item.updatedAt, item.working, item.answerConfirmed, item.resolvedWarnings, item.duplicateDecision, item.linkedQuestionId]);

  const explanationWarnings = item.warnings.filter((warning) => isExplanationMismatchWarning(warning.code));
  const otherWarnings = item.warnings.filter((warning) => !isExplanationMismatchWarning(warning.code));

  const pendingReviewWarnings = item.warnings.filter(
    (warning) =>
      isReviewConfirmationWarning(warning.code, warning.severity) &&
      !acknowledged.includes(warning.code) &&
      !item.resolvedWarnings.includes(warning.code),
  );
  const unsupportedAll = item.warnings.filter(
    (warning) => warning.severity === "error" && warning.code === "unsupported_content",
  );
  const hardContentErrors = unsupportedAll.filter(
    (warning) => !isImportWarningResolved(warning, acknowledged) && !isImportWarningResolved(warning, item.resolvedWarnings),
  );
  const savedToBank = item.reviewState === "saved" || Boolean(item.savedQuestionId);
  const editingLocked = savedToBank && item.reviewState === "saved" && !reopened;
  const unsupportedPanelWarnings = savedToBank ? hardContentErrors : unsupportedAll;

  const buildForm = (patch: {
    reviewState?: string;
    answerConfirmed?: boolean;
    reviewEvent?: string;
    eventRef?: string;
    duplicateDecision?: string | null;
    linkedQuestionId?: string | null;
    workingOverride?: ImportWorking;
    acknowledgeOverride?: string[];
  }) => {
    const nextWorking = patch.workingOverride ?? working;
    const fd = new FormData();
    fd.set("itemId", item.id);
    fd.set("batchId", batchId);
    fd.set("expectedUpdatedAt", getUpdatedAt());
    fd.set("questionText", nextWorking.questionText);
    fd.set("optionsJson", JSON.stringify(nextWorking.options));
    fd.set("correctOptionLabel", nextWorking.correctOptionLabel ?? "");
    fd.set("explanation", nextWorking.explanation ?? "");
    fd.set("topicId", nextWorking.topicId ?? "");
    fd.set("difficulty", nextWorking.difficulty ?? "");
    fd.set("sourceLabel", nextWorking.sourceLabel ?? "");
    fd.set("assetsJson", JSON.stringify(nextWorking.assets ?? item.working.assets ?? []));
    fd.set("reviewState", patch.reviewState ?? item.reviewState);
    fd.set("duplicateDecision", patch.duplicateDecision ?? duplicateDecision ?? "");
    fd.set("linkedQuestionId", patch.linkedQuestionId ?? linkedQuestionId ?? "");
    fd.set("answerConfirmed", String(patch.answerConfirmed ?? false));
    fd.set(
      "acknowledgeWarnings",
      JSON.stringify(
        objectiveSaveAcknowledgements(mergeOptionStructureAcknowledgements(patch.acknowledgeOverride ?? acknowledged, {
          options: nextWorking.options,
          correctOptionLabel: nextWorking.correctOptionLabel,
          warningCodes: item.warnings.map((warning) => warning.code),
        })),
      ),
    );
    if (patch.reviewEvent) {
      fd.set("reviewEvent", patch.reviewEvent);
      if (patch.eventRef) fd.set("eventRef", patch.eventRef);
    }
    return fd;
  };

  const applyWorking = (next: ImportWorking, opts?: { clearConfirm?: boolean }) => {
    setWorking(next);
    if (opts?.clearConfirm !== false) setConfirmChecked(false);
    setAcknowledged((current) =>
      mergeOptionStructureAcknowledgements(current, {
        options: next.options,
        correctOptionLabel: next.correctOptionLabel,
        warningCodes: item.warnings.map((warning) => warning.code),
      }),
    );
  };

  const savedHooks = (source: ImportWorking): SaveHooks => ({
    onOk: (updatedAt) => {
      acceptedAt.current = updatedAt;
      setBaseline(workingSnapshot(source));
      setConfirmReviewOpen(false);
      setConfirmReviewAck(false);
      setLinkPaperPrompt(false);
      setReopened(false);
    },
    onError: (error) => {
      setProtectedEdit(error === "protected");
      setConflict(error === "conflict");
      setLatest(null);
      setFieldError(error === "answer" ? "answer" : error === "warnings" ? "warning" : error === "duplicate" ? "duplicate" : "save");
      setLocalError(t(`errors.${error}` as "errors.permission"));
    },
  });

  const identity = formatItemIdentity(item, t, sections);
  const answerConfirmedNow = confirmChecked;

  const saveChanges = () => {
    setLocalError(null);
    setFieldError(null);
    setProtectedEdit(false);
    if (!sectionLinked) {
      setLinkPaperPrompt(true);
      return;
    }
    if (item.duplicateMatches.length > 0 && !duplicateDecision && !item.duplicateDecision) {
      setFieldError("duplicate");
      setLocalError(t("bulkErrors.duplicate"));
      return;
    }
    if (hardContentErrors.length) {
      onSave(buildForm({ answerConfirmed: answerConfirmedNow }), "save", savedHooks(working));
      return;
    }
    if (pendingReviewWarnings.length && answerConfirmedNow) {
      setConfirmReviewAck(false);
      setConfirmReviewOpen(true);
      return;
    }
    onSave(buildForm({ answerConfirmed: answerConfirmedNow }), "save", savedHooks(working));
  };

  const confirmReviewAndSave = () => {
    if (!confirmReviewAck) return;
    const codes = [
      ...new Set([
        ...acknowledged,
        ...pendingReviewWarnings.map((warning) => warning.code),
      ]),
    ];
    if (!codes.length && !pendingReviewWarnings.length) return;
    setAcknowledged(codes);
    setLocalError(null);
    setFieldError(null);
    onSave(
      buildForm({
        answerConfirmed: true,
        acknowledgeOverride: codes,
      }),
      "save",
      {
        onOk: (updatedAt, meta) => {
          const banked =
            Boolean(meta?.savedQuestionId) ||
            meta?.reviewState === "saved" ||
            (meta?.reviewState === "approved" && !meta?.held);
          if (!banked) {
            // Acknowledge+save returned "held" — keep the dialog open with a clear reason.
            const unresolvedDuplicate =
              item.duplicateMatches.length > 0 && !duplicateDecision && !item.duplicateDecision;
            const errorKey = unresolvedDuplicate ? "bulkErrors.duplicate" : "errors.warnings";
            setFieldError(unresolvedDuplicate ? "duplicate" : "warning");
            setLocalError(t(errorKey as "errors.warnings"));
            setConfirmReviewAck(true);
            return;
          }
          savedHooks(working).onOk?.(updatedAt, meta);
        },
        onError: (error) => {
          // Keep the dialog open with a readable error instead of an endless save spinner.
          setConfirmReviewAck(true);
          savedHooks(working).onError?.(error);
        },
      },
    );
  };

  const skipItem = (keepEdits: boolean) => {
    if (!skipReason.trim()) return;
    const source = keepEdits ? working : item.working;
    setSkipPrompt(false);
    setLocalError(null);
    onSave(buildForm({
      workingOverride: source,
      reviewState: "excluded",
      reviewEvent: "excluded",
      eventRef: skipReason.trim(),
      answerConfirmed: answerContentChanged(item.working, source) ? false : confirmChecked,
    }), "skip", savedHooks(source));
  };

  const restoreItem = () => {
    setLocalError(null);
    onSave(buildForm({ reviewState: "pending", reviewEvent: "restored", workingOverride: item.working, answerConfirmed: false }), "skip", savedHooks(item.working));
  };

  useEffect(() => {
    registerSave(saveChanges);
    return () => registerSave(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- expose latest save handler to navigation guard
  }, [registerSave, working, item, itemUpdatedAt, confirmChecked, acknowledged, duplicateDecision, linkedQuestionId]);

  return (
    <section className={styles.review} aria-labelledby="import-review-title">
      <div className={styles.reviewHead}>
        <h3 id="import-review-title" data-testid="import-review-identity">{identity}</h3>
        <span className={styles.reviewTags}>
          {status === "saved" ? <span className={styles.changesTag} data-testid="import-saved-bank">{t("savedToBankTag")}</span> : null}
          {status === "needs_review" && item.heldForReview && !dirty ? <span className={styles.changesTag} data-testid="import-changes-saved">{t("changesSavedTag")}</span> : null}
          <span className={styles.statusTag} data-status={status} data-testid="import-review-status">{t(`statuses.${status}`)}</span>
        </span>
        <span data-testid="import-review-stamp" hidden aria-hidden="true">{itemUpdatedAt}</span>
      </div>
      {editingLocked ? (
        <p className={styles.hint} data-testid="import-saved-locked-hint">{t("savedLockedHint")}</p>
      ) : null}
      <fieldset className={styles.reviewBody} disabled={locked || editingLocked}>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionQuestion")}</h4>
          {(working.sectionPreamble ?? "").trim() ? (
            <p className={styles.hint} data-testid="import-section-preamble">{working.sectionPreamble}</p>
          ) : null}
          <label>
            <span className="sr-only">{t("questionText")}</span>
            <RichSourceEditor
              className={`${common.textarea} ${styles.compactField}`}
              rows={Math.min(6, Math.max(2, working.questionText.split("\n").length || 2))}
              value={working.questionText}
              brokenLabel={t("tableBroken")}
              headingLabel={t("tableHeading")}
              testId="import-question-text"
              onChange={(questionText) => {
                applyWorking(
                  { ...working, questionText },
                  {
                    clearConfirm:
                      confirmationText(questionText) !== confirmationText(item.working.questionText),
                  },
                );
              }}
            />
          </label>
          {item.warnings.some((warning) => warning.code === "statement_labels_irregular") && item.extracted.statements?.length ? (
            <div id="import-statement-labels" className={styles.fieldGrid} data-testid="import-statement-labels">
              <p className={styles.hint}>{t("statementLabelsHelp")}</p>
              {item.extracted.statements.map((statement) => {
                const currentLabel = statementLabelInQuestion(working.questionText, statement.text, statement.label);
                return (
                  <label key={`${statement.paragraph}-${statement.label}`}>
                    <span className={common.label}>{statement.text.slice(0, 90)}</span>
                    <input
                      className={common.input}
                      value={currentLabel}
                      data-testid={`import-statement-label-${statement.paragraph}`}
                      onChange={(event) => {
                        const questionText = replaceStatementLabel(
                          working.questionText,
                          statement.text,
                          currentLabel,
                          event.currentTarget.value,
                        );
                        applyWorking({ ...working, questionText });
                      }}
                    />
                  </label>
                );
              })}
            </div>
          ) : null}
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionAnswers")}</h4>
          <p className={styles.extractedMeta}>
            {extractedLabel ? t("extractedAnswer", { label: extractedLabel }) : t("noExtractedAnswer")}
          </p>
          {selected ? (
            <p className={styles.extractedMeta}>
              {t("selectedAnswer", { label: selected.label })}
            </p>
          ) : null}
          <div className={styles.options} id="import-answer-options">
            {working.options.map((option, optionIndex) => {
              const labelMatches = working.options.filter(
                (row) => row.label.trim().toUpperCase() === option.label.trim().toUpperCase(),
              ).length;
              const ambiguousLabel = labelMatches !== 1;
              const isCorrect =
                !ambiguousLabel &&
                Boolean(working.correctOptionLabel) &&
                working.correctOptionLabel!.trim().toUpperCase() === option.label.trim().toUpperCase();
              const splitPreview = proposeJoinedOptionSplit(option.text, option.label);
              return (
                <div
                  key={`${item.id}-opt-${optionIndex}-${option.label}`}
                  className={styles.optionRow}
                  data-correct={isCorrect || undefined}
                  data-ambiguous={ambiguousLabel || undefined}
                >
                  <span className={styles.optionLetter} aria-hidden="true">{option.label || "—"}</span>
                  <input
                    id={`import-option-${item.id}-${optionIndex}`}
                    className={cn(common.input, styles.optionTextInput)}
                    value={option.text}
                    aria-label={t("optionText", { label: option.label || String(optionIndex + 1) })}
                    data-testid={`import-option-${optionIndex}`}
                    onChange={(event) => {
                      const text = event.currentTarget.value;
                      applyWorking({
                        ...working,
                        options: working.options.map((row, index) => (index === optionIndex ? { ...row, text } : row)),
                      });
                    }}
                  />
                  <label className={styles.optionCorrect}>
                    <input
                      type="radio"
                      name={`correct-${item.id}`}
                      value={`${optionIndex}:${option.label}`}
                      checked={isCorrect}
                      disabled={ambiguousLabel}
                      onChange={() => {
                        if (ambiguousLabel) return;
                        applyWorking({ ...working, correctOptionLabel: option.label });
                      }}
                    />
                    <span>{t("correctOption")}</span>
                  </label>
                  {working.options.length > 2 ? (
                    <button
                      type="button"
                      className={styles.optionRemove}
                      data-testid={`import-remove-option-${optionIndex}`}
                      aria-label={t("removeOption", { label: option.label || String(optionIndex + 1) })}
                      disabled={busy || locked}
                      onClick={() => {
                        const removed = option.label.trim().toUpperCase();
                        const options = working.options.filter((_, index) => index !== optionIndex);
                        applyWorking({
                          ...working,
                          options,
                          correctOptionLabel:
                            (working.correctOptionLabel ?? "").trim().toUpperCase() === removed
                              ? null
                              : working.correctOptionLabel,
                        });
                      }}
                    >
                      <Trash2 aria-hidden="true" size={14} />
                    </button>
                  ) : null}
                  {splitPreview ? (
                    <div className={styles.splitPreview} data-testid={`import-split-preview-${optionIndex}`}>
                      <p className={styles.hint}>{t("splitOptionsHint", { count: splitPreview.length })}</p>
                      <ul>
                        {splitPreview.map((part) => (
                          <li key={`${optionIndex}-${part.label}`}>
                            <strong>{part.label}.</strong> {part.text}
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        className={cn(common.buttonSecondary, styles.splitApply)}
                        data-testid={`import-split-apply-${optionIndex}`}
                        disabled={busy || locked}
                        onClick={() => {
                          const others = working.options.filter((_, index) => index !== optionIndex);
                          const used = new Set(splitPreview.map((part) => part.label.toUpperCase()));
                          const merged = [
                            ...splitPreview,
                            ...others.filter((row) => !used.has(row.label.trim().toUpperCase())),
                          ].sort((a, b) => a.label.localeCompare(b.label));
                          applyWorking({ ...working, options: merged, correctOptionLabel: null });
                        }}
                      >
                        {t("splitOptionsApply")}
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
          {(() => {
            const missing = nextMissingOptionLabel(working.options.map((option) => option.label));
            const peel = proposeExplanationOptionPeel(working.explanation ?? "");
            const stemSplit = working.options.length < 2 ? proposeStemOptionSplit(working.questionText) : null;
            return (
              <div className={styles.optionTools}>
                {missing && working.options.length < 8 ? (
                  <button
                    type="button"
                    className={common.buttonSecondary}
                    data-testid="import-add-option"
                    disabled={busy || locked}
                    onClick={() => {
                      applyWorking({
                        ...working,
                        options: [...working.options, { label: missing, text: "" }].sort((a, b) =>
                          a.label.localeCompare(b.label),
                        ),
                      });
                    }}
                  >
                    <Plus aria-hidden="true" size={14} /> {t("addOptionLetter", { label: missing })}
                  </button>
                ) : null}
                {peel &&
                !working.options.some((option) => option.label.trim().toUpperCase() === peel.option.label) ? (
                  <button
                    type="button"
                    className={common.buttonSecondary}
                    data-testid="import-peel-explanation-option"
                    disabled={busy || locked}
                    onClick={() => {
                      applyWorking({
                        ...working,
                        explanation: peel.remainingExplanation,
                        options: [...working.options, peel.option].sort((a, b) => a.label.localeCompare(b.label)),
                        correctOptionLabel: peel.option.label,
                      });
                    }}
                  >
                    {t("peelExplanationOption", { label: peel.option.label, text: peel.option.text.slice(0, 48) })}
                  </button>
                ) : null}
                {stemSplit ? (
                  <button
                    type="button"
                    className={common.buttonSecondary}
                    data-testid="import-peel-stem-options"
                    disabled={busy || locked}
                    onClick={() => {
                      applyWorking({
                        ...working,
                        questionText: stemSplit.questionText,
                        options: stemSplit.options,
                        correctOptionLabel: null,
                      });
                    }}
                  >
                    {t("peelStemOptions", { count: stemSplit.options.length })}
                  </button>
                ) : null}
              </div>
            );
          })()}
          {working.options.some(
            (option, index, all) =>
              all.filter((row) => row.label.trim().toUpperCase() === option.label.trim().toUpperCase()).length !== 1,
          ) ? (
            <p className={styles.hint} role="status" data-testid="import-ambiguous-options">
              {t("ambiguousOptionLabels")}
            </p>
          ) : null}
          {selected && !ambiguousOptions ? (
            <label className={styles.confirmCheck}>
              <input
                type="checkbox"
                data-testid="import-confirm-answer"
                disabled={busy}
                checked={confirmChecked}
                onChange={(event) => setConfirmChecked(event.currentTarget.checked)}
              />
              <span>{t("confirmAnswerCheckbox", { label: selected.label, text: selected.text })}</span>
            </label>
          ) : null}
          <p className={styles.hint}>
            {confirmChecked
              ? t("answerConfirmedState", { label: selected?.label ?? "" })
              : selectionDiffersFromExtracted
                ? t("explicitAnswerHint", { label: selected?.label ?? "" })
                : t("answerCandidateHint")}
          </p>
          {fieldError === "answer" && localError ? <p className={styles.error} role="alert">{localError}</p> : null}
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionExplanation")}</h4>
          <div className={styles.explanationBox} data-expanded={explanationExpanded || undefined}>
            <label>
              <span className="sr-only">{t("explanation")}</span>
              <RichSourceEditor
                className={`${common.textarea} ${styles.compactField}`}
                rows={explanationExpanded ? 12 : Math.min(6, Math.max(3, (working.explanation ?? "").split("\n").length || 3))}
                value={working.explanation ?? ""}
                testId="import-explanation"
                brokenLabel={t("tableBroken")}
                headingLabel={t("tableHeading")}
                onChange={(explanation) => applyWorking({ ...working, explanation }, { clearConfirm: false })}
              />
            </label>
            <button type="button" className={styles.textButton} onClick={() => setExplanationExpanded((value) => !value)}>
              {explanationExpanded ? t("explanationCollapse") : t("explanationExpand")}
            </button>
          </div>
          {(item.extracted.explanation ?? "").trim() &&
          (item.extracted.explanation ?? "").trim() !== (working.explanation ?? "").trim() ? (
            <details className={styles.extractedDisclosure}>
              <summary>{t("extractedExplanationLabel")}</summary>
              <p className={styles.extractedExplanation}>{item.extracted.explanation}</p>
            </details>
          ) : null}
          <ImportAssetGallery
            assets={working.assets ?? item.working.assets ?? []}
            disabled={busy || locked || editingLocked}
            t={t}
            onRoleChange={(assetId, role) => applyWorking(relocateImportAsset(working, assetId, role), { clearConfirm: false })}
          />
          {unsupportedPanelWarnings.length ? (
            <UnsupportedContentPanel
              item={item}
              warnings={unsupportedPanelWarnings}
              resolvedWarnings={acknowledged}
              assets={working.assets ?? item.working.assets ?? []}
              siblings={siblings}
              locked={busy || locked || editingLocked}
              getUpdatedAt={getUpdatedAt}
              onError={(code) => {
                setFieldError("warning");
                setLocalError(t(`errors.${code}` as "errors.permission"));
              }}
              onResolved={(result) => {
                adoptVersion(result.updatedAt);
                setAcknowledged(result.resolvedWarnings);
                const attached = result.asset;
                if (attached) {
                  setWorking((current) => {
                    const assets = [...(current.assets ?? []).filter((asset) => asset.paragraph !== attached.paragraph), attached];
                    const marker = attached.storagePath
                      ? `![${attached.alt || "Figure"}](eps-asset:${attached.storagePath})`
                      : null;
                    if (!marker) return { ...current, assets };
                    if (attached.role === "explanation") {
                      const explanation = (current.explanation ?? "").includes(marker)
                        ? current.explanation
                        : [(current.explanation ?? "").trim(), marker].filter(Boolean).join("\n\n");
                      return { ...current, assets, explanation };
                    }
                    const questionText = current.questionText.includes(marker)
                      ? current.questionText
                      : [current.questionText.trim(), marker].filter(Boolean).join("\n\n");
                    return { ...current, assets, questionText };
                  });
                }
                onUnsupportedResolved?.({
                  updatedAt: result.updatedAt,
                  resolvedWarnings: result.resolvedWarnings,
                  reassignedToItemId: result.reassignedToItemId,
                });
              }}
              t={t}
            />
          ) : null}
          {fieldError === "warning" && localError ? <p className={styles.error} role="alert">{localError}</p> : null}
          <ExplanationReview
            warnings={explanationWarnings}
            acknowledged={acknowledged}
            explanation={working.explanation}
            disabled={busy}
            onToggle={(code, checked) => {
              setAcknowledged((current) => (checked ? [...new Set([...current, code])] : current.filter((itemCode) => itemCode !== code)));
            }}
            t={t}
          />
          <WarningList
            warnings={otherWarnings}
            resolvedWarnings={acknowledged}
            extractedOnly={false}
            explanation={working.explanation}
            selectedAnswer={working.correctOptionLabel}
            t={t}
          />
          {!dirty && status === "needs_review" ? (
            <SaveReviewReasons
              item={item}
              working={working}
              acknowledged={acknowledged}
              confirmChecked={confirmChecked}
              sectionLinked={sectionLinked}
              t={t}
            />
          ) : null}
        </div>
        {item.reviewState === "saved" && item.savedQuestionId ? (
          <div className={styles.fieldGrid} data-testid="import-saved-bank-link">
            <p className={styles.hint}>{t("duplicateStateSavedFromImport")}</p>
            <p className={styles.hint}>
              {item.duplicateDecision === "link_existing"
                ? t("savedReuseResult", {
                    preview:
                      item.duplicateMatches.find((match) => match.questionId === (item.linkedQuestionId || item.savedQuestionId))?.preview?.slice(0, 80) ||
                      t("savedBankQuestion"),
                  })
                : t("savedNewBankQuestion")}
            </p>
            <Link href={`${adminRoutes.questions}/${item.savedQuestionId}`} className={styles.metaLink} data-testid="import-open-saved-question">
              {t("openSavedBankQuestion")}
            </Link>
          </div>
        ) : item.duplicateMatches.length ? (
          <div className={styles.fieldGrid} data-testid="import-duplicate-panel">
            <p className={styles.hint}>
              {item.duplicateMatches.some((match) => match.kind === "exact" && match.targetType === "bank_question")
                ? t("duplicateStateAwaitingReuse")
                : t("duplicateStateAwaitingNew")}
            </p>
            <p className={styles.hint}>{t("duplicateIntro")}</p>
            <ul className={styles.warnings}>
              {item.duplicateMatches.map((match) => (
                <li key={`${match.targetType}:${match.questionId ?? match.itemId}`}>
                  {match.preview} ({match.kind === "exact" ? t("duplicateKindExact") : match.kind === "possible" ? t("duplicateKindPossible") : match.kind})
                </li>
              ))}
            </ul>
            <div className={styles.filters}>
              <button
                type="button"
                className={styles.chip}
                disabled={busy}
                data-active={duplicateDecision === "new" || undefined}
                onClick={() => {
                  setDuplicateDecision("new");
                  setLinkedQuestionId(null);
                }}
              >
                {t("duplicateNew")}
              </button>
              {item.duplicateMatches
                .filter((match) => match.targetType === "bank_question" && match.kind === "exact" && Boolean(match.questionId))
                .map((match) => (
                  <button
                    key={match.questionId!}
                    type="button"
                    className={styles.chip}
                    disabled={busy}
                    data-active={linkedQuestionId === match.questionId || undefined}
                    onClick={() => {
                      setDuplicateDecision("link_existing");
                      setLinkedQuestionId(match.questionId!);
                    }}
                  >
                    {t("duplicateLink", { preview: match.preview.slice(0, 40) })}
                  </button>
                ))}
            </div>
          </div>
        ) : null}
        <details className={styles.source}>
          <summary>{t("questionMetadata")}</summary>
          <div className={styles.fieldGrid}>
            <label>
              <span className={common.label}>{t("topicOptional")}</span>
              <AdminSelect
                id={`topic-${item.id}`}
                labelId={`topic-${item.id}-label`}
                value={working.topicId ?? ""}
                onChange={(value) => setWorking({ ...working, topicId: value || null })}
                options={[{ value: "", label: t("noTopic") }, ...topics.map((topic) => ({ value: topic.id, label: topic.name }))]}
              />
            </label>
          </div>
        </details>
        <details className={styles.source}>
          <summary>{t("sourceExtract")}</summary>
          <div className={styles.theoryOriginal} data-testid="import-extracted-question">
            <RichContent source={item.extracted.questionText} />
          </div>
          {item.extracted.statements?.length ? (
            <pre>{item.extracted.statements.map((statement) => `${statement.label}. ${statement.text}`).join("\n")}</pre>
          ) : null}
          {item.extracted.options?.length ? (
            <pre data-testid="import-extracted-options">
              {item.extracted.options.map((option) => `${option.label}. ${option.text}`).join("\n")}
              {item.extracted.answer?.label
                ? `\n${t("extractedAnswer", { label: item.extracted.answer.label })}`
                : ""}
            </pre>
          ) : null}
          {(item.extracted.explanation ?? "").trim() ? (
            <div className={styles.theoryOriginal} data-testid="import-extracted-explanation">
              <RichContent source={item.extracted.explanation ?? ""} />
            </div>
          ) : null}
          {item.extracted.warnings?.length ? (
            <WarningList warnings={item.extracted.warnings} resolvedWarnings={[]} extractedOnly t={t} />
          ) : null}
        </details>
      </fieldset>
      <ConfirmDialog
        open={skipPrompt}
        title={t("skipItem")}
        description={t("skipUnsaved")}
        cancelLabel={t("unsavedCancel")}
        confirmLabel={t("skipKeepEdits")}
        pending={busy}
        confirmDisabled={!skipReason.trim()}
        alternative={dirty && skipReason.trim() ? { label: t("skipDiscard"), onSelect: () => skipItem(false) } : undefined}
        onCancel={() => setSkipPrompt(false)}
        onConfirm={() => skipItem(true)}
      >
        <label>
          {t("exclusionReason")}
          <textarea className={common.textarea} value={skipReason} maxLength={500} onChange={(event) => setSkipReason(event.target.value)} />
        </label>
      </ConfirmDialog>
      <ConfirmDialog
        open={confirmReviewOpen}
        title={t("confirmReviewTitle")}
        description={t("confirmReviewBody")}
        cancelLabel={t("confirmReviewBack")}
        confirmLabel={t("confirmReviewSave")}
        pending={pendingKind === "save"}
        confirmDisabled={!confirmReviewAck}
        wide
        testId="import-confirm-review"
        confirmTestId="import-confirm-review-save"
        onCancel={() => {
          setConfirmReviewOpen(false);
          setConfirmReviewAck(false);
        }}
        onConfirm={confirmReviewAndSave}
      >
        <div className={styles.confirmReviewBody}>
          <p className={styles.confirmReviewIdentity} data-testid="import-confirm-review-identity">{identity}</p>
          {selected ? (
            <p className={styles.hint} data-testid="import-confirm-review-answer">
              {t("answerConfirmedState", { label: selected.label })} — {selected.text}
            </p>
          ) : null}
          <ul className={styles.warnings} data-testid="import-confirm-review-warnings">
            {pendingReviewWarnings.map((warning, index) => (
              <li key={warningInstanceKey(warning, index, "confirm-review")} data-severity={warning.severity}>
                {explanationIssueText(warning, working.explanation, t)}
              </li>
            ))}
          </ul>
          <label className={styles.confirmCheck}>
            <input
              type="checkbox"
              data-testid="import-confirm-review-ack"
              checked={confirmReviewAck}
              onChange={(event) => setConfirmReviewAck(event.currentTarget.checked)}
            />
            <span>{t("confirmReviewAck")}</span>
          </label>
          {(fieldError === "save" || fieldError === "duplicate" || fieldError === "warning") && localError ? (
            <p className={styles.error} role="alert" data-testid="import-confirm-review-error">
              {localError}
            </p>
          ) : null}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={linkPaperPrompt}
        title={t("saveReasonLinkPaper")}
        description={t("linkPaperBeforeSave")}
        cancelLabel={t("confirmReviewBack")}
        confirmLabel={t("choosePaper")}
        pending={false}
        testId="import-link-paper-prompt"
        onCancel={() => setLinkPaperPrompt(false)}
        onConfirm={() => {
          setLinkPaperPrompt(false);
          document.getElementById("import-sections")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }}
      />
      {(fieldError === "save" || fieldError === "duplicate") && localError ? <p className={styles.error} role="alert" data-testid="import-save-error">{localError}</p> : null}
      {conflict ? (
        <div className={styles.warningPanel} data-testid="import-conflict">
          {latest ? (
            <>
              <h4 className={styles.sectionLabel}>{t("latestVersionTitle")}</h4>
              <p className={styles.hint}>{t("latestAnswer", { label: latest.answerLabel || "—" })}</p>
              <p className={styles.hint}>{latest.explanation || t("warningStillMissing")}</p>
              <button
                type="button"
                className={common.buttonSecondary}
                onClick={() => {
                  setWorking(latest.working);
                  setBaseline(workingSnapshot(latest.working));
                  setConfirmChecked(latest.answerConfirmed);
                  acceptedAt.current = latest.updatedAt;
                  adoptVersion(latest.updatedAt);
                  setConflict(false);
                  setLatest(null);
                  setLocalError(null);
                  setFieldError(null);
                }}
              >
                {t("useLatestVersion")}
              </button>
            </>
          ) : (
            <button
              type="button"
              className={common.buttonSecondary}
              data-testid="import-show-latest"
              onClick={() => {
                void loadImportItemVersionAction(item.id).then((result) => {
                  if (result && "working" in result) setLatest(result);
                });
              }}
            >
              {t("showLatestVersion")}
            </button>
          )}
        </div>
      ) : null}
      {protectedEdit && item.savedQuestionId ? (
        <p className={styles.hint}><Link href={`${adminRoutes.questions}/${item.savedQuestionId}`}>{t("editBankQuestion")}</Link></p>
      ) : null}
      <div className={styles.reviewActions}>
        <details className={styles.moreActions}>
          <summary>{t("moreActions")}</summary>
          <div className={styles.moreActionList}>
            <button
              type="button"
              className={common.buttonSecondary}
              disabled={busy}
              onClick={() => { setSkipReason(""); setSkipPrompt(true); }}
            >
              {t("skipItem")}
            </button>
            {item.reviewState === "excluded" ? (
              <button type="button" className={common.buttonSecondary} disabled={busy} data-testid="import-restore" onClick={restoreItem}>
                {t("restoreItem")}
              </button>
            ) : null}
            <ImportRemovalButton batchId={batchId} itemId={item.id} onRemoved={() => onItemRemoved?.(item.id)} />
            <ImportExtractionRepairPanel
              batchId={batchId}
              item={item}
              siblings={siblings}
              getUpdatedAt={getUpdatedAt}
              adoptVersion={adoptVersion}
              disabled={busy || locked}
              onApplied={(result) => {
                adoptVersion(result.updatedAt);
                if (result.excluded) router.refresh();
              }}
            />
          </div>
        </details>
        <button type="button" className={common.buttonSecondary} disabled={!canPrevious || busy} onClick={onPrevious}>
          <ChevronLeft aria-hidden="true" size={16} /> {t("previous")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={!canNext || busy} onClick={onNext}>
          {t("next")} <ChevronRight aria-hidden="true" size={16} />
        </button>
        {editingLocked ? (
          <button
            type="button"
            className={common.button}
            disabled={busy}
            data-testid="import-reopen-saved"
            onClick={() => setReopened(true)}
          >
            {t("reopenForEditing")}
          </button>
        ) : (
          <button
            type="button"
            className={common.button}
            disabled={busy}
            aria-busy={pendingKind === "save" || undefined}
            data-testid="import-save"
            onClick={saveChanges}
          >
            <Save aria-hidden="true" size={16} />{" "}
            {pendingKind === "save"
              ? t("saving")
              : reopened || (savedToBank && item.reviewState !== "saved")
                ? t("saveCorrections")
                : t("save")}
          </button>
        )}
      </div>
    </section>
  );
}

function explanationIssueText(
  warning: ImportBatchItemRecord["warnings"][number],
  explanation: string | null | undefined,
  t: ReturnType<typeof useTranslations<"admin.import">>,
) {
  if (warning.code === "missing_explanation") {
    return (explanation ?? "").trim() ? t("warningMissingOriginal") : t("warningStillMissing");
  }
  return warning.message;
}

function ImportAssetGallery({
  assets,
  disabled,
  t,
  onRoleChange,
}: {
  assets: NonNullable<ImportWorking["assets"]>;
  disabled?: boolean;
  t: ReturnType<typeof useTranslations<"admin.import">>;
  onRoleChange?: (assetId: string, role: NonNullable<ImportWorking["assets"]>[number]["role"]) => void;
}) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [enlarged, setEnlarged] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<string, string> = {};
      for (const asset of assets) {
        if (!asset.storagePath) continue;
        const result = await signImportAssetAction(asset.storagePath);
        if (result && "url" in result && !cancelled) next[asset.id] = result.url;
      }
      if (!cancelled) setUrls(next);
    })();
    return () => {
      cancelled = true;
    };
  }, [assets]);
  if (!assets.length) return null;
  return (
    <section className={styles.assetGallery} aria-label={t("assetsTitle")} data-testid="import-asset-gallery">
      <h4 className={styles.sectionLabel}>{t("assetsTitle")}</h4>
      <ul className={styles.assetList}>
        {assets.map((asset) => {
          const url = asset.storagePath ? urls[asset.id] : null;
          return (
            <li key={asset.id} className={styles.assetCard} data-role={asset.role}>
              <p className={styles.hint}>
                {t("assetRole", { role: t(`assetRoles.${asset.role}` as "assetRoles.question") })}
                {asset.staffReplacement ? ` · ${t("assetReplaced")}` : asset.recovered ? ` · ${t("assetRecovered")}` : null}
              </p>
              {asset.role !== "shared" ? (
                <button
                  type="button"
                  className={common.buttonSecondary}
                  disabled={disabled || !onRoleChange}
                  data-testid={`import-asset-role-${asset.id}`}
                  onClick={() => onRoleChange?.(asset.id, asset.role === "explanation" ? "question" : "explanation")}
                >
                  {t(asset.role === "explanation" ? "assetMoveToQuestion" : "assetMoveToExplanation")}
                </button>
              ) : null}
              {url ? (
                <button type="button" className={styles.assetThumb} onClick={() => setEnlarged(url)} aria-label={t("assetEnlarge")}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={asset.alt || t("assetsTitle")} />
                </button>
              ) : (
                <p className={styles.hint}>{asset.alt || t("assetPending")}</p>
              )}
              <label className={styles.confirmCheck}>
                <span className="sr-only">{t("assetAlt")}</span>
                <input
                  className={common.input}
                  value={asset.alt}
                  readOnly
                  aria-label={t("assetAlt")}
                />
              </label>
            </li>
          );
        })}
      </ul>
      {enlarged ? <AssetLightbox src={enlarged} closeLabel={t("assetClose")} onClose={() => setEnlarged(null)} /> : null}
    </section>
  );
}

function ExplanationReview({
  warnings,
  acknowledged,
  explanation,
  disabled,
  onToggle,
  t,
}: {
  warnings: ImportBatchItemRecord["warnings"];
  acknowledged: string[];
  explanation?: string | null;
  disabled: boolean;
  onToggle: (code: string, checked: boolean) => void;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  if (!warnings.length) return null;
  const groups = new Map<string, ImportBatchItemRecord["warnings"]>();
  for (const warning of warnings) {
    const text = explanationIssueText(warning, explanation, t);
    const list = groups.get(text) ?? [];
    list.push(warning);
    groups.set(text, list);
  }
  return (
    <section id="import-explanation-review" className={styles.warningPanel} aria-label={t("explanationReview")}>
      <h4 className={styles.sectionLabel}>{t("explanationReview")}</h4>
      <ul className={styles.warnings}>
        {[...groups.entries()].map(([text, group], groupIndex) => {
          const checked = group.every((warning) => acknowledged.includes(warning.code));
          const key = group.map((warning, index) => warningInstanceKey(warning, index, `explain-${groupIndex}`)).join("|");
          return (
            <li key={key} data-severity={group[0]?.severity} data-warning-key={key}>
              <span>{text}</span>
              <label className={styles.confirmCheck}>
                <input
                  type="checkbox"
                  data-testid={`import-ack-${group[0]?.code}`}
                  disabled={disabled}
                  checked={checked}
                  onChange={(event) => {
                    for (const warning of group) onToggle(warning.code, event.currentTarget.checked);
                  }}
                />
                <span>{t("acknowledgeIssue")}</span>
              </label>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function warningText(
  warning: ImportBatchItemRecord["warnings"][number],
  explanation: string | null | undefined,
  t: ReturnType<typeof useTranslations<"admin.import">>,
  selectedAnswer?: string | null,
) {
  if (warning.code === "missing_answer_candidate" && selectedAnswer) {
    return t("warningAnswerNowSelected", { label: selectedAnswer });
  }
  if (!isExplanationWarning(warning.code)) {
    return extractedStyleWarning(warning) ? t("warningExtractionOnly", { message: warning.message }) : warning.message;
  }
  if ((explanation ?? "").trim()) {
    return warning.code === "missing_explanation" || warning.code === "explanation_possibly_displaced"
      ? t("warningMissingOriginal")
      : t("warningEditedNote", { message: warning.message });
  }
  return t("warningStillMissing");
}

function extractedStyleWarning(warning: ImportBatchItemRecord["warnings"][number]) {
  return warning.code === "manual_numbering" || warning.code === "missing_answer_candidate" || warning.code === "weak_answer_signal";
}

function SaveReviewReasons({
  item,
  working,
  acknowledged,
  confirmChecked,
  sectionLinked,
  t,
}: {
  item: ImportBatchItemRecord;
  working: ImportWorking;
  acknowledged: string[];
  confirmChecked: boolean;
  sectionLinked: boolean;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  const reasons: { id: string; label: string; href?: string }[] = [];
  const selected = (working.correctOptionLabel ?? "").trim();
  if (!selected || (!confirmChecked && !item.answerConfirmed)) {
    reasons.push({ id: "confirm-answer", label: t("saveReasonConfirmAnswer"), href: "#import-answer-options" });
  }
  const openExplanation = item.warnings.some(
    (warning) =>
      isExplanationMismatchWarning(warning.code) &&
      !acknowledged.includes(warning.code) &&
      !item.resolvedWarnings.includes(warning.code),
  );
  if (openExplanation) reasons.push({ id: "explanation", label: t("saveReasonExplanation"), href: "#import-explanation-review" });
  const openTheoryOption = item.warnings.some(
    (warning) =>
      warning.code === "theory_prompt_in_option" &&
      !acknowledged.includes(warning.code) &&
      !item.resolvedWarnings.includes(warning.code),
  );
  if (openTheoryOption) {
    reasons.push({ id: "theory-option", label: t("saveReasonTheoryOption"), href: "#import-answer-options" });
  }
  if (
    item.warnings.some((warning) => warning.code === "statement_labels_irregular" && !isImportWarningResolved(warning, acknowledged))
  ) {
    reasons.push({ id: "statement-labels", label: t("saveReasonStatementLabels"), href: "#import-statement-labels" });
  }
  if (!optionLabelsUnique(working.options)) {
    reasons.push({ id: "ambiguous-options", label: t("saveReasonAmbiguousOptions"), href: "#import-answer-options" });
  }
  if (!sectionLinked) reasons.push({ id: "paper", label: t("saveReasonLinkPaper"), href: "#import-sections" });
  if (item.duplicateMatches.length && !item.duplicateDecision) {
    reasons.push({ id: "duplicate", label: t("saveReasonDuplicate") });
  }
  if (
    item.warnings.some(
      (warning) =>
        warning.severity === "error" &&
        warning.code === "unsupported_content" &&
        !isImportWarningResolved(warning, acknowledged) &&
        !isImportWarningResolved(warning, item.resolvedWarnings),
    )
  ) {
    reasons.push({ id: "unsupported", label: t("saveReasonUnsupported"), href: "#import-unsupported-panel" });
  }
  if (!reasons.length) reasons.push({ id: "generic", label: t("saveReasonGeneric") });
  return (
    <div className={styles.theoryNote} data-testid="import-save-reasons">
      <strong>{t("saveReasonsTitle")}</strong>
      <ul className={styles.saveReasons}>
        {reasons.map((reason) => (
          <li key={reason.id}>
            {reason.href ? <a href={reason.href}>{reason.label}</a> : reason.label}
          </li>
        ))}
      </ul>
    </div>
  );
}

function WarningList({
  warnings,
  resolvedWarnings,
  extractedOnly,
  explanation,
  selectedAnswer,
  t,
}: {
  warnings: ImportBatchItemRecord["warnings"];
  resolvedWarnings: string[];
  extractedOnly: boolean;
  explanation?: string | null;
  selectedAnswer?: string | null;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  if (!warnings.length) return null;
  return (
    <ul className={styles.warnings} data-scope={extractedOnly ? "extracted" : undefined}>
      {warnings.map((warning, index) => {
        const resolved = isImportWarningResolved(warning, resolvedWarnings);
        const key = warningInstanceKey(warning, index, extractedOnly ? "extracted" : "working");
        return (
          <li
            key={key}
            data-severity={warning.severity}
            data-resolved={resolved || undefined}
            data-warning-key={key}
            data-testid={`import-warning-${warning.code}`}
          >
            <span>{extractedOnly ? t("extractedWarning", { message: warning.message }) : warningText(warning, explanation, t, selectedAnswer)}</span>
            {resolved ? <span className={styles.resolvedTag}>{t("warningResolvedTag")}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
