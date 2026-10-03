"use client";

import { AlertCircle, ChevronLeft, ChevronRight, MoreHorizontal, Save, Trash2, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition, type Ref } from "react";

import { AdminSelect, AdminSelectField } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import paperStyles from "@/components/admin/content/exam-paper.module.css";
import { ActionMenu } from "@/components/admin/content/exam-paper-ui";
import styles from "@/components/admin/import/import.module.css";
import { ImportRemovalButton, ImportRemovalDialog } from "@/components/admin/import/import-removal";
import { adminRoutes } from "@/lib/constants/routes";
import {
  answerContentChanged,
  batchProgress,
  confirmationText,
  importUiStatus,
  isExplanationWarning,
  type ImportUiStatus,
  type ImportWorking,
} from "@/lib/import/batch-rules";
import type { ImportBatchItemRecord, ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import {
  attachImportPaperAction,
  bulkConfirmImportAnswersAction,
  loadImportItemVersionAction,
  publishImportPaperAction,
  recordBulkImportSaveAction,
  saveImportItemAction,
  saveReadyImportItemsAction,
  updateImportItemAction,
  type BulkSaveItemResult,
  type PublishIssue,
  type UpdateImportItemResult,
} from "@/lib/import/import-batch-actions";
import { compareImportStamps } from "@/lib/import/import-stamp";
import { cn } from "@/utils/cn";

type UpdateImportItemFn = (
  previous: unknown,
  formData: FormData,
) => Promise<UpdateImportItemResult>;

type PaperOption = { id: string; title: string };
type TopicOption = { id: string; name: string };

type PendingKind = "save" | "skip" | "resolve" | "bulk" | "bulkSave" | "publish" | null;

/** Items per Server Function call. Calls are dispatched one at a time, so this also sets the progress step. */
const BULK_SAVE_CHUNK = 4;

type BulkFailure = { itemId: string; number: number; error: NonNullable<BulkSaveItemResult["error"]> };
type BulkReport = { saved: number; alreadySaved: number; needsReview: number; failed: BulkFailure[] };
type SavedOverride = { updatedAt: string; reviewState: ImportBatchItemRecord["reviewState"]; savedQuestionId: string | null };

const ITEM_ISSUE_CODES = ["needs_review", "unconfirmed", "explanation", "not_publishable"] as const;
type IssueGroupKey = "unsaved_ready" | (typeof ITEM_ISSUE_CODES)[number];

function itemNumber(item: Pick<ImportBatchItemRecord, "sourceNumber" | "sequence">) {
  return item.sourceNumber ?? item.sequence;
}

type SaveHooks = {
  onOk?: (updatedAt: string) => void;
  onError?: (error: string) => void;
};

function workingSnapshot(working: ImportWorking) {
  return JSON.stringify(working);
}

export function ImportWorkspace({
  batch,
  papers,
  topics,
  listHref,
  paperHref,
  paperLabel,
  resume = false,
  updateItemAction = updateImportItemAction,
  saveItemAction = saveImportItemAction,
  externalTimestamps,
}: {
  batch: ImportBatchRecord;
  papers: PaperOption[];
  topics: TopicOption[];
  listHref: string;
  paperHref?: string;
  paperLabel?: string;
  resume?: boolean;
  updateItemAction?: UpdateImportItemFn;
  saveItemAction?: UpdateImportItemFn;
  externalTimestamps?: Record<string, string>;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [filter, setFilter] = useState<ImportUiStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [publishIssues, setPublishIssues] = useState<PublishIssue[] | null>(null);
  const [pendingKind, setPendingKind] = useState<PendingKind>(null);
  const [navGuard, setNavGuard] = useState<{ targetId: string } | null>(null);
  const [bulkGuard, setBulkGuard] = useState<{ onlyIds: string[] | null } | null>(null);
  const [bulkProgress, setBulkProgress] = useState<{ done: number; total: number } | null>(null);
  const [bulkReport, setBulkReport] = useState<BulkReport | null>(null);
  const [overrides, setOverrides] = useState<Record<string, SavedOverride>>({});
  const [removeOpen, setRemoveOpen] = useState(false);
  const summaryRef = useRef<HTMLElement>(null);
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
      batch.items.map((item) => {
        const override = overrides[item.id];
        const order = override ? compareImportStamps(override.updatedAt, item.updatedAt) : null;
        const effective = override && order != null && order > 0
          ? { ...item, reviewState: override.reviewState, savedQuestionId: override.savedQuestionId, updatedAt: override.updatedAt, heldForReview: false }
          : item;
        return { item: effective, status: importUiStatus(effective) };
      }),
    [batch.items, overrides],
  );

  const counts = useMemo(() => batchProgress(allItems.map((entry) => entry.item)), [allItems]);

  const listFor = useCallback(
    (nextFilter: ImportUiStatus | "all", nextSearch: string) => {
      const needle = nextSearch.trim().toLowerCase();
      return allItems.filter((entry) => {
        if (nextFilter !== "all" && entry.status !== nextFilter) return false;
        if (!needle) return true;
        return entry.item.working.questionText.toLowerCase().includes(needle) || String(itemNumber(entry.item)).includes(needle);
      });
    },
    [allItems],
  );

  const items = useMemo(() => listFor(filter, search), [listFor, filter, search]);
  const readyItems = allItems.filter((entry) => entry.status === "ready").map((entry) => entry.item);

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
            if (result.error === "conflict") setNotice(t("conflictNotice"));
            else if (result.error === "answer" || result.error === "warnings" || result.error === "duplicate" || result.error === "protected") setNotice(null);
            else setNotice(t(`errors.${result.error}` as "errors.permission"));
          } else if (result && "updatedAt" in result && result.updatedAt) {
            const savedId = String(formData.get("itemId") ?? "");
            mergeStamp(savedId, result.updatedAt);
            dirtyRef.current = false;
            if (result.reviewState === "saved" && result.savedQuestionId) {
              const override: SavedOverride = { updatedAt: result.updatedAt, reviewState: "saved", savedQuestionId: result.savedQuestionId };
              setOverrides((previous) => ({ ...previous, [savedId]: override }));
            }
            if (kind === "save") {
              setNotice(result.held ? t("savedReviewRequired") : result.savedQuestionId ? t("savedToBank") : t("changesSaved"));
            } else {
              setNotice(null);
            }
            hooks?.onOk?.(result.updatedAt);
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
    if (writeLockRef.current || !batch.examPaperId) return;
    const targets = readyItems.filter((item) => !onlyIds || onlyIds.includes(item.id));
    const savedBefore = counts.saved;
    const needsBefore = counts.needs;
    if (targets.length === 0) {
      setBulkReport({ saved: 0, alreadySaved: savedBefore, needsReview: needsBefore, failed: [] });
      return;
    }
    writeLockRef.current = true;
    setPendingKind("bulkSave");
    setBulkReport(null);
    setNotice(null);
    setBulkProgress({ done: 0, total: targets.length });
    const numbers = new Map(targets.map((item) => [item.id, itemNumber(item)]));
    startTransition(async () => {
      const results: BulkSaveItemResult[] = [];
      try {
        for (let start = 0; start < targets.length; start += BULK_SAVE_CHUNK) {
          const chunk = targets.slice(start, start + BULK_SAVE_CHUNK).map((item) => ({ itemId: item.id, expectedUpdatedAt: stampFor(item.id) }));
          let outcome: Awaited<ReturnType<typeof saveReadyImportItemsAction>> | null = null;
          try {
            outcome = await saveReadyImportItemsAction(batch.id, chunk);
          } catch {
            outcome = null;
          }
          if (!outcome || "error" in outcome) {
            const reason = outcome && "error" in outcome ? outcome.error : null;
            const error: BulkSaveItemResult["error"] = reason === "permission" || reason === "paperRequired" ? reason : "saveFailed";
            const rest: BulkSaveItemResult[] = targets.slice(start).map((item) => ({ itemId: item.id, outcome: "failed", error }));
            if (error === "permission" || error === "paperRequired") {
              results.push(...rest);
              break;
            }
            results.push(...rest.slice(0, chunk.length));
          } else {
            const saved: Record<string, SavedOverride> = {};
            for (const result of outcome.results) {
              results.push(result);
              // Only a version this call wrote may replace the editor's; others could hide another tab's edit.
              if (result.outcome === "saved" && result.updatedAt) {
                mergeStamp(result.itemId, result.updatedAt);
                saved[result.itemId] = { updatedAt: result.updatedAt, reviewState: "saved", savedQuestionId: result.savedQuestionId ?? null };
              }
            }
            if (Object.keys(saved).length) setOverrides((previous) => ({ ...previous, ...saved }));
          }
          setBulkProgress({ done: Math.min(start + BULK_SAVE_CHUNK, targets.length), total: targets.length });
        }
      } finally {
        const saved = results.filter((result) => result.outcome === "saved").length;
        const already = results.filter((result) => result.outcome === "already_saved").length;
        const held = results.filter((result) => result.outcome === "needs_review").length;
        const failed = results
          .filter((result) => result.outcome === "failed")
          .map((result) => ({ itemId: result.itemId, number: numbers.get(result.itemId) ?? 0, error: result.error ?? "saveFailed" }));
        const report = { saved, alreadySaved: savedBefore + already, needsReview: needsBefore + held, failed };
        setBulkReport(report);
        setBulkProgress(null);
        if (saved > 0) setPublishIssues(null);
        writeLockRef.current = false;
        setPendingKind(null);
        router.refresh();
        void recordBulkImportSaveAction(batch.id, { saved, alreadySaved: report.alreadySaved, needsReview: report.needsReview, failed: failed.length });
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

  if (batch.items.length === 0) {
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
    if (dirtyRef.current) setNavGuard({ targetId });
    else setSelectedId(targetId);
  };

  const changeList = (nextFilter: ImportUiStatus | "all", nextSearch: string) => {
    setFilter(nextFilter);
    setSearch(nextSearch);
    if (dirtyRef.current) {
      setSelectedId(current?.id ?? null);
      return;
    }
    setSelectedId(listFor(nextFilter, nextSearch)[0]?.item.id ?? null);
  };

  const openIssueItem = (itemId: string) => {
    if (filter !== "all" || search) {
      setFilter("all");
      setSearch("");
    }
    requestNavigate(itemId);
  };

  const runBulkConfirm = () => {
    if (writeLockRef.current) return;
    writeLockRef.current = true;
    setPendingKind("bulk");
    const formData = new FormData();
    formData.set("batchId", batch.id);
    startTransition(async () => {
      try {
        const result = await bulkConfirmImportAnswersAction(formData);
        if (result && "items" in result) {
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

  const paperName = paperLabel ?? batch.paperTitle ?? papers.find((paper) => paper.id === batch.examPaperId)?.title ?? null;
  const membership = batch.paperMembership ?? null;
  const missingFromPaper = membership ? Math.max(0, membership.savedTotal - membership.savedOnPaper) : 0;
  const busy = pendingKind !== null;

  const filterRow = (value: ImportUiStatus | "all", count: number) => (
    <button
      key={value}
      type="button"
      className={styles.filterRow}
      data-active={filter === value || undefined}
      data-testid={`import-filter-${value}`}
      aria-pressed={filter === value}
      onClick={() => changeList(value, search)}
    >
      <span>{t(`filters.${value}`)}</span>
      <span className={styles.filterCount}>{count}</span>
    </button>
  );

  return (
    <div className={styles.workspaceShell}>
      {resume ? <p className={cn(common.banner, common.bannerInfo)} data-testid="import-resume-notice" role="status">{t("resumeNotice")}</p> : null}
      <header className={styles.batchHeader}>
        <div className={styles.batchTitle}>
          <h2 data-testid="import-filename">{batch.sourceFilename}</h2>
          <p className={styles.batchMetaLine}>
            <span data-testid="import-paper-name">{paperName ?? t("noPaper")}</span>
            <span aria-hidden="true">·</span>
            <span data-testid="import-progress">{t("listCounts", counts)}</span>
          </p>
          {membership && missingFromPaper > 0 ? (
            <p className={styles.membershipWarning} role="status" data-testid="import-membership-warning">
              <AlertCircle aria-hidden="true" size={14} /> {t("savedNotOnPaper", { count: missingFromPaper })}
            </p>
          ) : null}
        </div>
        <div className={styles.batchActions} role="toolbar" aria-label={t("batchActionsTitle")}>
          {paperHref && batch.examPaperId ? (
            <Link href={paperHref} className={cn(paperStyles.btn, paperStyles.btnSecondary)} data-testid="import-open-paper">
              {membership ? t("openPaperCount", { count: membership.paperTotal }) : t("openPaper")}
            </Link>
          ) : null}
          <button
            type="button"
            className={cn(paperStyles.btn, paperStyles.btnSecondary)}
            disabled={busy}
            aria-busy={pendingKind === "bulk" || undefined}
            data-testid="import-bulk-confirm"
            onClick={runBulkConfirm}
          >
            {pendingKind === "bulk" ? t("bulkConfirming") : t("bulkConfirm")}
          </button>
          <button
            type="button"
            className={cn(paperStyles.btn, paperStyles.btnSecondary)}
            disabled={busy || !batch.examPaperId || readyItems.length === 0}
            aria-busy={pendingKind === "bulkSave" || undefined}
            data-testid="import-save-all"
            onClick={() => requestBulkSave(null)}
          >
            <Save aria-hidden="true" size={16} /> {t("saveAllReady", { count: readyItems.length })}
          </button>
          <button
            type="button"
            className={cn(paperStyles.btn, paperStyles.btnPrimary)}
            disabled={busy || !batch.examPaperId}
            aria-busy={pendingKind === "publish" || undefined}
            data-testid="import-publish"
            onClick={runPublish}
          >
            {pendingKind === "publish" ? t("publishingPaper") : t("publishPaper")}
          </button>
          <ActionMenu
            label={t("moreActions")}
            trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
            items={[{ key: "remove", label: t("removeImport"), icon: <Trash2 size={16} />, tone: "danger", disabled: busy, onSelect: () => setRemoveOpen(true) }]}
          />
        </div>
      </header>
      <ImportRemovalDialog batchId={batch.id} open={removeOpen} onClose={() => setRemoveOpen(false)} />
      {!batch.examPaperId ? (
        <PaperAttach batchId={batch.id} papers={papers} onAttached={() => setNotice(t("paperAttached"))} />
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
          onRetry={() => requestBulkSave(bulkReport.failed.map((failure) => failure.itemId))}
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
          canSave={Boolean(batch.examPaperId)}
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

      <div className={styles.filterBar}>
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
          {filterRow("skipped", counts.skipped)}
        </div>
      </div>

      {notice ? <p className={cn(common.banner, common.bannerInfo)} role="status" data-testid="import-notice">{notice}</p> : null}

      {bulkGuard ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-bulk-guard-title" data-testid="import-bulk-guard">
          <p id="import-bulk-guard-title">{t("bulkUnsaved", { number: current ? itemNumber(current) : "" })}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setBulkGuard(null)}>{t("unsavedCancel")}</button>
            <button
              type="button"
              className={common.button}
              data-testid="import-bulk-guard-save"
              disabled={busy}
              onClick={() => {
                pendingBulkRef.current = bulkGuard;
                saveCurrentRef.current?.();
              }}
            >
              {t("bulkUnsavedSave")}
            </button>
          </div>
        </div>
      ) : null}

      {navGuard ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-nav-guard-title">
          <p id="import-nav-guard-title">{t("unsavedNavigate")}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setNavGuard(null)}>{t("unsavedCancel")}</button>
            <button
              type="button"
              className={common.buttonSecondary}
              onClick={() => {
                dirtyRef.current = false;
                setSelectedId(navGuard.targetId);
                setNavGuard(null);
              }}
            >
              {t("unsavedDiscard")}
            </button>
            <button
              type="button"
              className={common.button}
              onClick={() => {
                pendingNavRef.current = navGuard.targetId;
                saveCurrentRef.current?.();
              }}
            >
              {t("unsavedSave")}
            </button>
          </div>
        </div>
      ) : null}

      <div className={styles.navMobile}>
        <AdminSelect
          id="import-mobile-picker"
          labelId="import-mobile-picker-label"
          value={current?.id ?? ""}
          onChange={(value) => requestNavigate(value || null)}
          options={[
            ...(current && position < 0 ? [selectedEntry!] : []),
            ...items,
          ].map(({ item, status }) => ({
            value: item.id,
            label: t("mobilePickerOption", { number: itemNumber(item), status: t(`statuses.${status}`) }),
          }))}
        />
      </div>

      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <ol className={styles.itemList} aria-label={t("questionList")}>
            {items.map(({ item, status }) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.itemButton}
                  data-active={current?.id === item.id || undefined}
                  aria-current={current?.id === item.id || undefined}
                  data-testid={`import-item-${itemNumber(item)}`}
                  onClick={() => requestNavigate(item.id)}
                >
                  <span className={styles.itemHead}>
                    <span className={styles.itemNumber}>Q{itemNumber(item)}</span>
                    <span className={styles.statusTag} data-status={status}>{t(`statuses.${status}`)}</span>
                  </span>
                  <span className={styles.itemPreview}>{item.working.questionText}</span>
                  {status === "needs_review" && item.heldForReview ? <span className={styles.changesTag}>{t("changesSavedTag")}</span> : null}
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <div className={styles.editorPane}>
          {current ? <ReviewPanel
            key={current.id}
            batchId={batch.id}
            item={current}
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
            }}
            registerSave={(fn) => {
              saveCurrentRef.current = fn;
            }}
            t={t}
          /> : <p className={styles.hint}>{t("emptyFilter")}</p>}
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
  onRetry,
  onOpen,
  onDismiss,
  t,
}: {
  report: BulkReport;
  busy: boolean;
  onRetry: () => void;
  onOpen: (itemId: string) => void;
  onDismiss: () => void;
  t: Translate;
}) {
  const failed = report.failed.length;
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
      {failed ? (
        <>
          <ul className={styles.summaryList}>
            {report.failed.map((failure) => (
              <li key={failure.itemId}>
                <button type="button" className={styles.issueRef} onClick={() => onOpen(failure.itemId)}>Q{failure.number}</button>
                <span>{t(`bulkErrors.${failure.error}` as "bulkErrors.saveFailed")}</span>
              </li>
            ))}
          </ul>
          <div>
            <button type="button" className={cn(paperStyles.btn, paperStyles.btnSecondary)} disabled={busy} data-testid="import-retry-failed" onClick={onRetry}>
              {t("retryFailed", { count: failed })}
            </button>
          </div>
        </>
      ) : null}
    </section>
  );
}

type PublishSummaryProps = {
  issues: PublishIssue[];
  entries: { item: ImportBatchItemRecord; status: ImportUiStatus }[];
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
  const byNumber = new Map(entries.map((entry) => [itemNumber(entry.item), entry]));
  const byId = new Map(entries.map((entry) => [entry.item.id, entry.item]));
  const groups = new Map<IssueGroupKey, string[]>();
  const paperIssues: PublishIssue[] = [];
  for (const issue of issues) {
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

function PaperAttach({ batchId, papers, onAttached }: { batchId: string; papers: PaperOption[]; onAttached: () => void }) {
  const t = useTranslations("admin.import");
  return (
    <form action={async (formData) => { await attachImportPaperAction(formData); onAttached(); }} className={styles.attachForm}>
      <input type="hidden" name="batchId" value={batchId} />
      <label>
        <span className={common.label}>{t("choosePaper")}</span>
        <AdminSelectField
          id="import-paper"
          labelId="import-paper-label"
          name="examPaperId"
          defaultValue=""
          options={[{ value: "", label: t("choosePaperPlaceholder") }, ...papers.map((paper) => ({ value: paper.id, label: paper.title }))]}
        />
      </label>
      <button type="submit" className={common.buttonSecondary}>{t("attachPaper")}</button>
      <p className={styles.hint}>{t("paperHint")}</p>
    </form>
  );
}

function ReviewPanel({
  batchId,
  item,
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
  t,
}: {
  batchId: string;
  item: ImportBatchItemRecord;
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
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  const [working, setWorking] = useState(item.working);
  const [baseline, setBaseline] = useState(() => workingSnapshot(item.working));
  const [localError, setLocalError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<"answer" | "warning" | "save" | "duplicate" | null>(null);
  const [skipPrompt, setSkipPrompt] = useState(false);
  const dirtyNow = useRef(false);
  const seenItem = useRef(item.id);
  const acceptedAt = useRef(item.updatedAt);
  const [confirmChecked, setConfirmChecked] = useState(item.answerConfirmed);
  const [acknowledged, setAcknowledged] = useState<string[]>(item.resolvedWarnings);
  const [duplicateDecision, setDuplicateDecision] = useState(item.duplicateDecision);
  const [linkedQuestionId, setLinkedQuestionId] = useState(item.linkedQuestionId);
  const [protectedEdit, setProtectedEdit] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [latest, setLatest] = useState<{ updatedAt: string; explanation: string; answerLabel: string; working: ImportWorking; answerConfirmed: boolean } | null>(null);
  const status = importUiStatus(item);
  const busy = pendingKind !== null;
  const extractedLabel = (item.extracted.answer.label ?? "").trim().toUpperCase();
  const selectedLabel = (working.correctOptionLabel ?? "").trim().toUpperCase();
  const explicitSelection = selectedLabel !== "" && selectedLabel !== extractedLabel;
  const dirty = workingSnapshot(working) !== baseline;
  const selected = working.options.find((option) => option.label.toUpperCase() === (working.correctOptionLabel ?? "").toUpperCase()) ?? null;
  useEffect(() => {
    dirtyNow.current = dirty;
    onDirtyChange(dirty);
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
      setLocalError(null);
      setFieldError(null);
      setConflict(false);
      setLatest(null);
      setSkipPrompt(false);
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

  const explanationWarnings = item.warnings.filter((warning) => isExplanationWarning(warning.code));
  const otherWarnings = item.warnings.filter((warning) => !isExplanationWarning(warning.code));

  const buildForm = (patch: {
    reviewState?: string;
    answerConfirmed?: boolean;
    reviewEvent?: string;
    eventRef?: string;
    duplicateDecision?: string | null;
    linkedQuestionId?: string | null;
    workingOverride?: ImportWorking;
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
    fd.set("reviewState", patch.reviewState ?? item.reviewState);
    fd.set("duplicateDecision", patch.duplicateDecision ?? duplicateDecision ?? "");
    fd.set("linkedQuestionId", patch.linkedQuestionId ?? linkedQuestionId ?? "");
    fd.set("answerConfirmed", String(patch.answerConfirmed ?? false));
    fd.set("acknowledgeWarnings", JSON.stringify(acknowledged));
    if (patch.reviewEvent) {
      fd.set("reviewEvent", patch.reviewEvent);
      if (patch.eventRef) fd.set("eventRef", patch.eventRef);
    }
    return fd;
  };

  const savedHooks = (source: ImportWorking): SaveHooks => ({
    onOk: (updatedAt) => {
      acceptedAt.current = updatedAt;
      setBaseline(workingSnapshot(source));
    },
    onError: (error) => {
      setProtectedEdit(error === "protected");
      setConflict(error === "conflict");
      setLatest(null);
      setFieldError(error === "answer" ? "answer" : error === "warnings" ? "warning" : error === "duplicate" ? "duplicate" : "save");
      setLocalError(t(`errors.${error}` as "errors.permission"));
    },
  });

  const saveChanges = () => {
    setLocalError(null);
    setFieldError(null);
    setProtectedEdit(false);
    onSave(buildForm({
      answerConfirmed: explicitSelection || confirmChecked,
    }), "save", savedHooks(working));
  };

  const skipItem = (keepEdits: boolean) => {
    const source = keepEdits ? working : item.working;
    setSkipPrompt(false);
    setLocalError(null);
    onSave(buildForm({
      workingOverride: source,
      reviewState: "excluded",
      reviewEvent: "excluded",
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
  }, [registerSave, working, item, itemUpdatedAt, confirmChecked, acknowledged, explicitSelection, duplicateDecision, linkedQuestionId]);

  return (
    <section className={styles.review} aria-labelledby="import-review-title">
      <div className={styles.reviewHead}>
        <h3 id="import-review-title">{t("reviewTitle", { number: item.sourceNumber ?? item.sequence })}</h3>
        <span className={styles.reviewTags}>
          {status === "needs_review" && item.heldForReview && !dirty ? <span className={styles.changesTag} data-testid="import-changes-saved">{t("changesSavedTag")}</span> : null}
          <span className={styles.statusTag} data-status={status} data-testid="import-review-status">{t(`statuses.${status}`)}</span>
        </span>
        <span data-testid="import-review-stamp" hidden aria-hidden="true">{itemUpdatedAt}</span>
      </div>
      <fieldset className={styles.reviewBody} disabled={locked}>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionQuestion")}</h4>
          <label>
            <span className="sr-only">{t("questionText")}</span>
            <textarea
              className={`${common.textarea} ${styles.compactField}`}
              rows={Math.min(6, Math.max(2, working.questionText.split("\n").length || 2))}
              value={working.questionText}
              onChange={(event) => {
                const questionText = event.currentTarget.value;
                setWorking({ ...working, questionText });
                if (confirmationText(questionText) !== confirmationText(item.working.questionText)) setConfirmChecked(false);
              }}
            />
          </label>
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionAnswers")}</h4>
          <div className={styles.options}>
          {working.options.map((option) => (
            <label key={option.label} className={styles.optionRow} data-correct={working.correctOptionLabel?.toUpperCase() === option.label.toUpperCase() || undefined}>
              <input
                type="radio"
                name={`correct-${item.id}`}
                checked={working.correctOptionLabel?.toUpperCase() === option.label.toUpperCase()}
                onChange={() => {
                  setWorking({ ...working, correctOptionLabel: option.label });
                  if (option.label.toUpperCase() !== extractedLabel) setConfirmChecked(false);
                }}
              />
              <span className={styles.optionEditor}>
                <strong>{option.label}.</strong>
                <input
                  className={common.input}
                  value={option.text}
                  aria-label={t("optionText", { label: option.label })}
                  data-testid={`import-option-${option.label}`}
                  onChange={(event) => {
                    const text = event.currentTarget.value;
                    setWorking({
                      ...working,
                      options: working.options.map((row) => row.label === option.label ? { ...row, text } : row),
                    });
                    setConfirmChecked(false);
                  }}
                />
              </span>
            </label>
          ))}
          </div>
          {selected && !explicitSelection ? (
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
          <p className={styles.hint}>{explicitSelection ? t("explicitAnswerHint", { label: selected?.label ?? "" }) : confirmChecked ? t("answerConfirmedState", { label: selected?.label ?? "" }) : t("answerCandidateHint")}</p>
          {fieldError === "answer" && localError ? <p className={styles.error} role="alert">{localError}</p> : null}
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionExplanation")}</h4>
          <label>
            <span className="sr-only">{t("explanation")}</span>
            <textarea
              className={`${common.textarea} ${styles.compactField}`}
              rows={Math.min(8, Math.max(3, (working.explanation ?? "").split("\n").length || 3))}
              value={working.explanation ?? ""}
              data-testid="import-explanation"
              onChange={(event) => setWorking({ ...working, explanation: event.currentTarget.value })}
            />
          </label>
          {fieldError === "warning" && localError ? <p className={styles.error} role="alert">{localError}</p> : null}
          <ExplanationReview
            warnings={explanationWarnings}
            acknowledged={acknowledged}
            explanation={working.explanation}
            disabled={busy}
            onToggle={(code, checked) => {
              setAcknowledged((current) => checked ? [...new Set([...current, code])] : current.filter((itemCode) => itemCode !== code));
            }}
            t={t}
          />
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("topicOptional")}</h4>
          <AdminSelect
            id={`topic-${item.id}`}
            labelId={`topic-${item.id}-label`}
            value={working.topicId ?? ""}
            onChange={(value) => setWorking({ ...working, topicId: value || null })}
            options={[{ value: "", label: t("noTopic") }, ...topics.map((topic) => ({ value: topic.id, label: topic.name }))]}
          />
          <WarningList
            warnings={otherWarnings}
            resolvedWarnings={acknowledged}
            extractedOnly={false}
            explanation={working.explanation}
            t={t}
          />
        </div>
      {item.duplicateMatches.length ? (
        <div className={styles.fieldGrid}>
          <p className={styles.hint}>{t("duplicateIntro")}</p>
          <ul className={styles.warnings}>
            {item.duplicateMatches.map((match) => (
              <li key={`${match.targetType}:${match.questionId ?? match.itemId}`}>
                {match.preview} ({match.kind})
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
          <summary>{t("sourceExtract")}</summary>
          <pre>{item.extracted.questionText}</pre>
          {item.extracted.statements.length ? <pre>{item.extracted.statements.map((statement) => `${statement.label}. ${statement.text}`).join("\n")}</pre> : null}
          {item.extracted.warnings.length ? (
            <WarningList
              warnings={item.extracted.warnings}
              resolvedWarnings={[]}
              extractedOnly
              t={t}
            />
          ) : null}
        </details>
      </fieldset>
      {skipPrompt ? (
        <div className={styles.dialog} role="dialog" aria-labelledby="import-skip-title">
          <p id="import-skip-title">{t("skipUnsaved")}</p>
          <div className={styles.dialogActions}>
            <button type="button" className={common.buttonSecondary} onClick={() => setSkipPrompt(false)}>{t("unsavedCancel")}</button>
            <button type="button" className={common.buttonSecondary} disabled={busy} onClick={() => skipItem(false)}>{t("skipDiscard")}</button>
            <button type="button" className={common.button} disabled={busy} onClick={() => skipItem(true)}>{t("skipKeepEdits")}</button>
          </div>
        </div>
      ) : null}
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
              disabled={busy || item.reviewState === "excluded"}
              onClick={() => (dirty ? setSkipPrompt(true) : skipItem(false))}
            >
              {t("skipItem")}
            </button>
            {item.reviewState === "excluded" ? (
              <button type="button" className={common.buttonSecondary} disabled={busy} data-testid="import-restore" onClick={restoreItem}>
                {t("restoreItem")}
              </button>
            ) : null}
            <ImportRemovalButton batchId={batchId} itemId={item.id} label={t("removeItem")} />
          </div>
        </details>
        <button type="button" className={common.buttonSecondary} disabled={!canPrevious || busy} onClick={onPrevious}>
          <ChevronLeft aria-hidden="true" size={16} /> {t("previous")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={!canNext || busy} onClick={onNext}>
          {t("next")} <ChevronRight aria-hidden="true" size={16} />
        </button>
        <button
          type="button"
          className={common.button}
          disabled={busy}
          aria-busy={pendingKind === "save" || undefined}
          data-testid="import-save"
          onClick={saveChanges}
        >
          <Save aria-hidden="true" size={16} /> {pendingKind === "save" ? t("saving") : t("save")}
        </button>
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
    <section className={styles.warningPanel} aria-label={t("explanationReview")}>
      <h4 className={styles.sectionLabel}>{t("explanationReview")}</h4>
      <ul className={styles.warnings}>
        {[...groups.entries()].map(([text, group]) => {
          const checked = group.every((warning) => acknowledged.includes(warning.code));
          return (
            <li key={group.map((warning) => warning.code).join("|")} data-severity={group[0]?.severity}>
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
) {
  if (!isExplanationWarning(warning.code)) return warning.message;
  if ((explanation ?? "").trim()) {
    return warning.code === "missing_explanation" || warning.code === "explanation_possibly_displaced"
      ? t("warningMissingOriginal")
      : t("warningEditedNote", { message: warning.message });
  }
  return t("warningStillMissing");
}

function WarningList({
  warnings,
  resolvedWarnings,
  extractedOnly,
  explanation,
  t,
}: {
  warnings: ImportBatchItemRecord["warnings"];
  resolvedWarnings: string[];
  extractedOnly: boolean;
  explanation?: string | null;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  if (!warnings.length) return null;
  return (
    <ul className={styles.warnings} data-scope={extractedOnly ? "extracted" : undefined}>
      {warnings.map((warning) => {
        const resolved = resolvedWarnings.includes(warning.code);
        return (
          <li key={warning.code} data-severity={warning.severity} data-resolved={resolved || undefined}>
            <span>{extractedOnly ? t("extractedWarning", { message: warning.message }) : warningText(warning, explanation, t)}</span>
            {resolved ? <span className={styles.resolvedTag}>{t("warningResolvedTag")}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}
