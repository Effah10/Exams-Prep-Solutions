"use client";

import { ChevronLeft, ChevronRight, Save } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import { AdminSelect, AdminSelectField } from "@/components/admin/content/admin-select";
import common from "@/components/admin/content/admin-content.module.css";
import styles from "@/components/admin/import/import.module.css";
import { adminRoutes } from "@/lib/constants/routes";
import {
  batchProgress,
  canApproveItem,
  hasBlockingImportWarnings,
  importUiStatus,
  isExplanationWarning,
  type ImportUiStatus,
  type ImportWorking,
} from "@/lib/import/batch-rules";
import type { ImportBatchItemRecord, ImportBatchRecord } from "@/lib/import/import-batch-supabase";
import {
  attachImportPaperAction,
  bulkConfirmImportAnswersAction,
  saveImportDraftsAction,
  resolveImportWarningAction,
  updateImportItemAction,
  type UpdateImportItemResult,
} from "@/lib/import/import-batch-actions";

type UpdateImportItemFn = (
  previous: unknown,
  formData: FormData,
) => Promise<UpdateImportItemResult>;

type PaperOption = { id: string; title: string };
type TopicOption = { id: string; name: string };

type PendingKind = "save" | "ready" | "resolve" | "drafts" | "bulk" | null;

function workingSnapshot(working: ImportWorking) {
  return JSON.stringify(working);
}

export function ImportWorkspace({
  batch,
  papers,
  topics,
  listHref,
  paperHref,
  updateItemAction = updateImportItemAction,
  externalTimestamps,
}: {
  batch: ImportBatchRecord;
  papers: PaperOption[];
  topics: TopicOption[];
  listHref: string;
  paperHref?: string;
  updateItemAction?: UpdateImportItemFn;
  externalTimestamps?: Record<string, string>;
}) {
  const t = useTranslations("admin.import");
  const router = useRouter();
  const [filter, setFilter] = useState<ImportUiStatus | "all">("all");
  const [search, setSearch] = useState("");
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState<string | null>(null);
  const [pendingKind, setPendingKind] = useState<PendingKind>(null);
  const [navGuard, setNavGuard] = useState<{ targetIndex: number } | null>(null);
  const dirtyRef = useRef(false);
  const pendingNavRef = useRef<number | null>(null);
  const saveCurrentRef = useRef<(() => void) | null>(null);
  /** One workspace write at a time; set synchronously so a double click cannot race the pending re-render. */
  const writeLockRef = useRef(false);
  const [itemTimestamps, setItemTimestamps] = useState<Record<string, string>>(() =>
    Object.fromEntries(batch.items.map((item) => [item.id, item.updatedAt])),
  );
  const [, startTransition] = useTransition();

  useEffect(() => {
    setItemTimestamps(Object.fromEntries(batch.items.map((item) => [item.id, item.updatedAt])));
  }, [batch.id, batch.items]);

  const counts = useMemo(() => batchProgress(batch.items), [batch.items]);

  const items = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const mapped = batch.items.map((item) => ({
      item,
      status: importUiStatus({ reviewState: item.reviewState, answerConfirmed: item.answerConfirmed }),
    }));
    return mapped.filter((entry) => {
      if (filter !== "all" && entry.status !== filter) return false;
      if (!needle) return true;
      const preview = entry.item.working.questionText.toLowerCase();
      const num = String(entry.item.sourceNumber ?? entry.item.sequence);
      return preview.includes(needle) || num.includes(needle);
    });
  }, [batch.items, filter, search]);

  useEffect(() => {
    if (index >= items.length) setIndex(Math.max(0, items.length - 1));
  }, [index, items.length]);

  const current = items[index]?.item ?? batch.items[0];

  const stampFor = (itemId: string) => externalTimestamps?.[itemId] ?? itemTimestamps[itemId] ?? batch.items.find((row) => row.id === itemId)?.updatedAt ?? "";

  const mergeStamp = (itemId: string, updatedAt?: string) => {
    if (itemId && updatedAt) setItemTimestamps((prev) => ({ ...prev, [itemId]: updatedAt }));
  };

  const runItemUpdate = useCallback(
    (formData: FormData, kind: PendingKind, onOk?: () => void) => {
      if (writeLockRef.current) return;
      writeLockRef.current = true;
      formData.set("batchId", batch.id);
      setPendingKind(kind);
      startTransition(async () => {
        try {
          const result = await updateItemAction({}, formData);
          if (result && "error" in result) {
            if (result.error === "conflict") setNotice(t("conflictNotice"));
            else if (result.error === "saveFailed") setNotice(t("errors.saveFailed"));
            else setNotice(t(`errors.${result.error}` as "errors.permission"));
          } else if (result && "updatedAt" in result && result.updatedAt) {
            mergeStamp(String(formData.get("itemId") ?? ""), result.updatedAt);
            dirtyRef.current = false;
            setNotice(kind === "ready" ? t("readySaved") : kind === "save" ? t("changesSaved") : null);
            onOk?.();
            router.refresh();
            if (pendingNavRef.current != null) {
              setIndex(pendingNavRef.current);
              pendingNavRef.current = null;
              setNavGuard(null);
            }
          }
        } finally {
          writeLockRef.current = false;
          setPendingKind(null);
        }
      });
    },
    [batch.id, router, t, updateItemAction],
  );

  const resolveWarning = useCallback(
    (formData: FormData) => {
      if (writeLockRef.current) return;
      writeLockRef.current = true;
      formData.set("batchId", batch.id);
      setPendingKind("resolve");
      startTransition(async () => {
        try {
          const result = await resolveImportWarningAction(formData);
          if (result && "error" in result) {
            if (result.error === "conflict") setNotice(t("conflictNotice"));
            else setNotice(t("errors.saveFailed"));
          } else if (result && "updatedAt" in result && result.updatedAt) {
            mergeStamp(String(formData.get("itemId") ?? ""), result.updatedAt);
            setNotice(t("warningResolved"));
            router.refresh();
          }
        } finally {
          writeLockRef.current = false;
          setPendingKind(null);
        }
      });
    },
    [batch.id, router, t],
  );

  if (!current) {
    return (
      <section className={styles.panel}>
        <p className={styles.hint}>{t("emptyBatch")}</p>
        <Link href={listHref} className={common.buttonSecondary}>{t("backToList")}</Link>
      </section>
    );
  }

  const runSaveDrafts = () => {
    if (writeLockRef.current) return;
    writeLockRef.current = true;
    setPendingKind("drafts");
    startTransition(async () => {
      try {
        const fd = new FormData();
        fd.set("batchId", batch.id);
        const outcome = await saveImportDraftsAction(fd);
        if ("error" in outcome) {
          setNotice(t(`errors.${outcome.error}` as "errors.permission"));
        } else {
          const parts: string[] = [];
          if (outcome.newlySaved) parts.push(t("draftsNewlySaved", { count: outcome.newlySaved }));
          if (outcome.failed) parts.push(t("draftsFailed", { count: outcome.failed }));
          if (outcome.alreadySaved && !outcome.newlySaved && !outcome.failed) {
            parts.push(t("draftsAlreadySaved", { count: outcome.alreadySaved }));
          }
          setNotice(parts.join(" ") || t("draftsNothingEligible"));
          router.refresh();
        }
      } finally {
        writeLockRef.current = false;
        setPendingKind(null);
      }
    });
  };

  const requestNavigate = (targetIndex: number) => {
    if (targetIndex === index) return;
    if (dirtyRef.current) setNavGuard({ targetIndex });
    else setIndex(targetIndex);
  };

  const paperName = batch.paperTitle ?? papers.find((paper) => paper.id === batch.examPaperId)?.title ?? null;

  const filterRow = (value: ImportUiStatus | "all", count: number) => (
    <button
      key={value}
      type="button"
      className={styles.filterRow}
      data-active={filter === value || undefined}
      onClick={() => {
        setFilter(value);
        setIndex(0);
      }}
    >
      <span>{t(`filters.${value}`)}</span>
      <span className={styles.filterCount}>{count}</span>
    </button>
  );

  return (
    <div className={styles.workspaceShell}>
      <div className={styles.batchMeta}>
        {!batch.examPaperId ? (
          <PaperAttach batchId={batch.id} papers={papers} onAttached={() => setNotice(t("paperAttached"))} />
        ) : (
          <p className={styles.metaLine}>
            <span>{t("linkedPaper")} <strong>{paperName ?? t("linkedPaperUntitled")}</strong></span>
            {paperHref ? <Link href={paperHref} className={styles.metaLink}>{t("openPaper")}</Link> : null}
          </p>
        )}
        <ul className={styles.progressStats} aria-label={t("batchProgressLabel")}>
          <li>{t("progressSaved", { count: counts.saved })}</li>
          <li>{t("progressReady", { count: counts.ready })}</li>
          <li>{t("progressNeeds", { count: counts.needs })}</li>
        </ul>
      </div>

      {notice ? <p className={common.bannerInfo} role="status">{notice}</p> : null}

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
                setIndex(navGuard.targetIndex);
                setNavGuard(null);
              }}
            >
              {t("unsavedDiscard")}
            </button>
            <button
              type="button"
              className={common.button}
              onClick={() => {
                pendingNavRef.current = navGuard.targetIndex;
                saveCurrentRef.current?.();
              }}
            >
              {t("unsavedSave")}
            </button>
          </div>
        </div>
      ) : null}

      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <div className={styles.sidebarTools}>
            <label className={styles.searchField}>
              <span className="sr-only">{t("searchQuestions")}</span>
              <input
                type="search"
                className={common.input}
                value={search}
                onChange={(event) => {
                  setSearch(event.currentTarget.value);
                  setIndex(0);
                }}
                placeholder={t("searchPlaceholder")}
              />
            </label>
            <div className={styles.filterList} role="group" aria-label={t("questionList")}>
              {filterRow("all", counts.total)}
              {filterRow("needs_review", counts.needs)}
              {filterRow("ready", counts.ready)}
              {filterRow("saved", counts.saved)}
              {filterRow("skipped", counts.skipped)}
            </div>
          </div>
          <ol className={styles.itemList} aria-label={t("questionList")}>
            {items.map(({ item, status }, itemIndex) => (
              <li key={item.id}>
                <button
                  type="button"
                  className={styles.itemButton}
                  data-active={(items[index]?.item.id === item.id) || undefined}
                  onClick={() => requestNavigate(itemIndex)}
                >
                  <span className={styles.itemHead}>
                    <span className={styles.itemNumber}>Q{item.sourceNumber ?? item.sequence}</span>
                    <span className={styles.statusTag} data-status={status}>{t(`statuses.${status}`)}</span>
                  </span>
                  <span className={styles.itemPreview}>{item.working.questionText}</span>
                </button>
              </li>
            ))}
          </ol>
        </aside>

        <div className={styles.editorPane}>
          <ReviewPanel
            batchId={batch.id}
            item={current}
            itemUpdatedAt={stampFor(current.id)}
            topics={topics}
            onSave={runItemUpdate}
            onResolveWarning={resolveWarning}
            pendingKind={pendingKind}
            onDirtyChange={(dirty) => {
              dirtyRef.current = dirty;
            }}
            registerSave={(fn) => {
              saveCurrentRef.current = fn;
            }}
            t={t}
          />
        </div>
      </div>

      <div className={styles.navMobile}>
        <AdminSelect
          id="import-mobile-picker"
          labelId="import-mobile-picker-label"
          value={String(index)}
          onChange={(value) => requestNavigate(Number.parseInt(value, 10) || 0)}
          options={items.map(({ item }, itemIndex) => ({
            value: String(itemIndex),
            label: t("mobilePickerOption", { number: item.sourceNumber ?? item.sequence, status: t(`statuses.${importUiStatus({ reviewState: item.reviewState, answerConfirmed: item.answerConfirmed })}`) }),
          }))}
        />
        <button type="button" className={common.buttonSecondary} disabled={index === 0} onClick={() => requestNavigate(Math.max(0, index - 1))}>
          <ChevronLeft aria-hidden="true" size={16} /> {t("previous")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={index >= items.length - 1} onClick={() => requestNavigate(Math.min(items.length - 1, index + 1))}>
          {t("next")} <ChevronRight aria-hidden="true" size={16} />
        </button>
      </div>

      <section className={styles.batchBar} aria-labelledby="import-batch-actions">
        <div>
          <h2 id="import-batch-actions" className={styles.batchBarTitle}>{t("batchActionsTitle")}</h2>
          <p className={styles.hint}>{t("batchActionsHint")}</p>
        </div>
        <div className={styles.batchBarActions}>
          <form
            action={async (formData) => {
              if (writeLockRef.current) return;
              writeLockRef.current = true;
              setPendingKind("bulk");
              try {
                await bulkConfirmImportAnswersAction(formData);
                router.refresh();
              } finally {
                writeLockRef.current = false;
                setPendingKind(null);
              }
            }}
          >
            <input type="hidden" name="batchId" value={batch.id} />
            <button type="submit" className={common.buttonSecondary} disabled={pendingKind !== null} aria-busy={pendingKind === "bulk" || undefined}>
              {pendingKind === "bulk" ? t("bulkConfirming") : t("bulkConfirm")}
            </button>
          </form>
          <button
            type="button"
            className={common.button}
            disabled={pendingKind !== null || !batch.examPaperId || counts.ready === 0}
            aria-busy={pendingKind === "drafts" || undefined}
            onClick={runSaveDrafts}
          >
            <Save aria-hidden="true" size={16} />{" "}
            {pendingKind === "drafts"
              ? t("savingDrafts")
              : t("saveReadyQuestionsCount", { count: counts.ready })}
          </button>
        </div>
      </section>
    </div>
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
  topics,
  onSave,
  onResolveWarning,
  pendingKind,
  onDirtyChange,
  registerSave,
  t,
}: {
  batchId: string;
  item: ImportBatchItemRecord;
  itemUpdatedAt: string;
  topics: TopicOption[];
  onSave: (formData: FormData, kind: PendingKind, onOk?: () => void) => void;
  onResolveWarning: (formData: FormData) => void;
  pendingKind: PendingKind;
  onDirtyChange: (dirty: boolean) => void;
  registerSave: (fn: (() => void) | null) => void;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  const [working, setWorking] = useState(item.working);
  const [baseline, setBaseline] = useState(() => workingSnapshot(item.working));
  const [localError, setLocalError] = useState<string | null>(null);
  const status = importUiStatus({ reviewState: item.reviewState, answerConfirmed: item.answerConfirmed });
  const readOnly = item.reviewState === "saved";
  const busy = pendingKind !== null;
  const dirty = workingSnapshot(working) !== baseline;

  useEffect(() => {
    onDirtyChange(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    setWorking(item.working);
    setBaseline(workingSnapshot(item.working));
    setLocalError(null);
  }, [item.id, item.updatedAt]);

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
    fd.set("expectedUpdatedAt", itemUpdatedAt);
    fd.set("questionText", nextWorking.questionText);
    fd.set("optionsJson", JSON.stringify(nextWorking.options));
    fd.set("correctOptionLabel", nextWorking.correctOptionLabel ?? "");
    fd.set("explanation", nextWorking.explanation ?? "");
    fd.set("topicId", nextWorking.topicId ?? "");
    fd.set("difficulty", nextWorking.difficulty ?? "");
    fd.set("sourceLabel", nextWorking.sourceLabel ?? "");
    fd.set("reviewState", patch.reviewState ?? item.reviewState);
    fd.set("duplicateDecision", patch.duplicateDecision ?? item.duplicateDecision ?? "");
    fd.set("linkedQuestionId", patch.linkedQuestionId ?? item.linkedQuestionId ?? "");
    fd.set("answerConfirmed", String(patch.answerConfirmed ?? item.answerConfirmed));
    if (patch.reviewEvent) {
      fd.set("reviewEvent", patch.reviewEvent);
      if (patch.eventRef) fd.set("eventRef", patch.eventRef);
    }
    return fd;
  };

  const saveChanges = () => {
    setLocalError(null);
    const reviewState = item.reviewState === "excluded" ? "excluded" : "pending";
    onSave(buildForm({ reviewState, reviewEvent: "correction" }), "save", () => {
      setBaseline(workingSnapshot(working));
    });
  };

  useEffect(() => {
    registerSave(saveChanges);
    return () => registerSave(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- expose latest save handler to navigation guard
  }, [registerSave, working, item, itemUpdatedAt]);

  const markReady = () => {
    setLocalError(null);
    const candidate = {
      reviewState: item.reviewState,
      answerConfirmed: item.answerConfirmed,
      duplicateDecision: item.duplicateDecision,
      linkedQuestionId: item.linkedQuestionId,
      duplicateMatches: item.duplicateMatches,
      warnings: item.warnings,
      resolvedWarnings: item.resolvedWarnings,
      working,
    };
    if (!canApproveItem({ ...candidate, reviewState: "approved" })) {
      if (!candidate.answerConfirmed) setLocalError(t("markReadyNeedsAnswer"));
      else if (hasBlockingImportWarnings(item.warnings, item.resolvedWarnings)) setLocalError(t("markReadyNeedsWarnings"));
      else if (item.duplicateMatches.length && !item.duplicateDecision) setLocalError(t("markReadyNeedsDuplicate"));
      else setLocalError(t("markReadyIncomplete"));
      return;
    }
    onSave(
      buildForm({ reviewState: "approved", answerConfirmed: true, reviewEvent: "approved", workingOverride: working }),
      "ready",
      () => setBaseline(workingSnapshot(working)),
    );
  };

  if (readOnly && item.savedQuestionId) {
    const editHref = `${adminRoutes.questions}/${item.savedQuestionId}`;
    return (
      <section className={styles.review} aria-labelledby="import-review-title">
        <div className={styles.reviewHead}>
          <h3 id="import-review-title">{t("reviewTitle", { number: item.sourceNumber ?? item.sequence })}</h3>
          <span className={styles.statusTag} data-status={status}>{t(`statuses.${status}`)}</span>
        </div>
        <div className={styles.reviewScroll}>
          <p className={styles.hint}>{t("savedItemHint")}</p>
          <p className={styles.savedPreview}>{item.working.questionText}</p>
        </div>
        <div className={styles.reviewActions}>
          <Link href={editHref} className={common.button}>{t("editBankQuestion")}</Link>
        </div>
      </section>
    );
  }

  return (
    <section className={styles.review} aria-labelledby="import-review-title">
      <div className={styles.reviewHead}>
        <h3 id="import-review-title">{t("reviewTitle", { number: item.sourceNumber ?? item.sequence })}</h3>
        <span className={styles.statusTag} data-status={status}>{t(`statuses.${status}`)}</span>
        <span data-testid="import-review-stamp" hidden aria-hidden="true">{itemUpdatedAt}</span>
      </div>
      {localError ? <p className={styles.error} role="alert">{localError}</p> : null}
      <div className={styles.reviewScroll}>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionQuestion")}</h4>
          <label>
            <span className="sr-only">{t("questionText")}</span>
            <textarea
              className={common.textarea}
              rows={4}
              value={working.questionText}
              disabled={readOnly}
              onChange={(event) => setWorking({ ...working, questionText: event.currentTarget.value })}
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
                disabled={readOnly}
                checked={working.correctOptionLabel?.toUpperCase() === option.label.toUpperCase()}
                    onChange={() => {
                  const next = { ...working, correctOptionLabel: option.label };
                  setWorking(next);
                  onSave(
                    buildForm({
                      workingOverride: next,
                      answerConfirmed: true,
                      reviewState: item.reviewState === "excluded" ? "excluded" : "pending",
                      reviewEvent: "answer_confirmed",
                    }),
                    "save",
                    () => setBaseline(workingSnapshot(next)),
                  );
                }}
              />
              <span><strong>{option.label}.</strong> {option.text}</span>
            </label>
          ))}
          </div>
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("sectionExplanation")}</h4>
          <label>
            <span className="sr-only">{t("explanation")}</span>
            <textarea
              className={common.textarea}
              rows={4}
              value={working.explanation ?? ""}
              disabled={readOnly}
              onChange={(event) => setWorking({ ...working, explanation: event.currentTarget.value })}
            />
          </label>
          <WarningList
            warnings={explanationWarnings}
            resolvedWarnings={item.resolvedWarnings}
            extractedOnly={false}
            itemId={item.id}
            itemUpdatedAt={itemUpdatedAt}
            pending={pendingKind === "resolve"}
            onResolve={onResolveWarning}
            t={t}
          />
        </div>
        <div className={styles.sectionBlock}>
          <h4 className={styles.sectionLabel}>{t("topicOptional")}</h4>
          <AdminSelect
            id={`topic-${item.id}`}
            labelId={`topic-${item.id}-label`}
            value={working.topicId ?? ""}
            disabled={readOnly}
            onChange={(value) => {
              const next = { ...working, topicId: value || null };
              setWorking(next);
              onSave(
                buildForm({ workingOverride: next, reviewState: item.reviewState === "excluded" ? "excluded" : "pending", reviewEvent: "correction" }),
                "save",
                () => setBaseline(workingSnapshot(next)),
              );
            }}
            options={[{ value: "", label: t("noTopic") }, ...topics.map((topic) => ({ value: topic.id, label: topic.name }))]}
          />
          <WarningList
            warnings={otherWarnings}
            resolvedWarnings={item.resolvedWarnings}
            extractedOnly={false}
            itemId={item.id}
            itemUpdatedAt={itemUpdatedAt}
            pending={pendingKind === "resolve"}
            onResolve={onResolveWarning}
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
              disabled={readOnly || busy}
              data-active={item.duplicateDecision === "new" || undefined}
              onClick={() =>
                onSave(
                  buildForm({ duplicateDecision: "new", linkedQuestionId: null, reviewState: "pending", reviewEvent: "duplicate_decision", eventRef: "new" }),
                  "save",
                )
              }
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
                  disabled={readOnly || busy}
                  data-active={item.linkedQuestionId === match.questionId || undefined}
                  onClick={() =>
                    onSave(
                      buildForm({
                        duplicateDecision: "link_existing",
                        linkedQuestionId: match.questionId!,
                        reviewState: "pending",
                        reviewEvent: "duplicate_decision",
                        eventRef: match.questionId!,
                      }),
                      "save",
                    )
                  }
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
              itemId={item.id}
              itemUpdatedAt={itemUpdatedAt}
              pending={false}
              onResolve={onResolveWarning}
              t={t}
            />
          ) : null}
        </details>
      </div>
      <div className={styles.reviewActions}>
        <button
          type="button"
          className={common.buttonSecondary}
          disabled={readOnly || busy}
          onClick={() => onSave(buildForm({ reviewState: "excluded", reviewEvent: "excluded" }), "save")}
        >
          {t("skipItem")}
        </button>
        <button
          type="button"
          className={common.buttonSecondary}
          disabled={readOnly || !dirty || busy}
          aria-busy={pendingKind === "save" || undefined}
          data-testid="import-save-changes"
          onClick={saveChanges}
        >
          {pendingKind === "save" ? t("savingChanges") : t("saveChanges")}
        </button>
        <button
          type="button"
          className={common.button}
          disabled={readOnly || busy}
          aria-busy={pendingKind === "ready" || undefined}
          data-testid="import-mark-ready"
          onClick={markReady}
        >
          {pendingKind === "ready" ? t("markingReady") : t("markReady")}
        </button>
      </div>
    </section>
  );
}

function WarningList({
  warnings,
  resolvedWarnings,
  extractedOnly,
  itemId,
  itemUpdatedAt,
  pending,
  onResolve,
  t,
}: {
  warnings: ImportBatchItemRecord["warnings"];
  resolvedWarnings: string[];
  extractedOnly: boolean;
  itemId: string;
  itemUpdatedAt: string;
  pending: boolean;
  onResolve: (formData: FormData) => void;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  if (!warnings.length) return null;
  return (
    <ul className={styles.warnings} data-scope={extractedOnly ? "extracted" : undefined}>
      {warnings.map((warning) => {
        const resolved = resolvedWarnings.includes(warning.code);
        const blocking = warning.severity === "error" && !resolved && !extractedOnly;
        return (
          <li key={warning.code} data-severity={warning.severity} data-resolved={resolved || undefined}>
            <span>{extractedOnly ? t("extractedWarning", { message: warning.message }) : warning.message}</span>
            {resolved ? <span className={styles.resolvedTag}>{t("warningResolvedTag")}</span> : null}
            {blocking ? (
              <button
                type="button"
                className={common.buttonSecondary}
                disabled={pending}
                data-testid={`resolve-warning-${warning.code}`}
                onClick={() => {
                  const fd = new FormData();
                  fd.set("itemId", itemId);
                  fd.set("expectedUpdatedAt", itemUpdatedAt);
                  fd.set("warningCode", warning.code);
                  fd.set("resolutionNote", warning.message);
                  onResolve(fd);
                }}
              >
                {t("resolveWarning")}
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
