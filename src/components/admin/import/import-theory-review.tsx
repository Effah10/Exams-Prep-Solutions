"use client";

import { MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useState, useTransition } from "react";
import { useTranslations } from "next-intl";

import common from "@/components/admin/content/admin-content.module.css";
import { ActionMenu, ConfirmDialog } from "@/components/admin/content/exam-paper-ui";
import { ImportItemRemovalDialog } from "@/components/admin/import/import-removal";
import styles from "@/components/admin/import/import.module.css";
import type { ImportReviewState } from "@/lib/import/batch-rules";
import type { ImportBatchItemRecord } from "@/lib/import/import-batch-supabase";
import type { ImportSaveError } from "@/lib/import/rpc-errors";
import {
  adoptTheoryRecoveredUnsupportedAction,
  attachTheoryUnsupportedReplacementAction,
  approveTheoryImportItemAction,
  approveTheorySuggestionAction,
  correctTheoryImportItemAction,
  previewTheoryUnsupportedRecoveredAction,
  recordTheoryScopeCorrectionAction,
  resetTheoryImportItemAction,
  resolveTheoryUnsupportedBlankAction,
  saveTheoryImportItemAction,
  setTheoryImportRubricAction,
} from "@/lib/import/theory-import-actions";
import { currentRubricApproval, currentSuggestionApproval, pendingSuggestionKeys, theoryRubricRevision, theorySuggestionRevision } from "@/lib/import/theory-review-status";
import {
  correctionTree,
  draftMark,
  marksConflict,
  setPartMarks,
  theoryScopeMismatch,
  theoryScopeText,
  type TheoryApproval,
  type TheoryContentPart,
  type TheoryContentTree,
  type TheoryRubricPoint,
  type TheorySuggestionContent,
  type TheoryWorkingTree,
} from "@/lib/import/theory-stage";
import { adminRoutes } from "@/lib/constants/routes";
import { formatItemIdentity } from "@/lib/import/item-identity";
import type { ImportSectionRecord } from "@/lib/import/import-batch-supabase";
import { isImportWarningResolved, unsupportedContentResolutionKey, warningInstanceKey, warningParagraphs } from "@/lib/import/warning-identity";
import type { ImportWorkingAsset } from "@/lib/import/batch-rules";

export function TheoryReview({
  batchId,
  item,
  sections = [],
  reviewerNames,
  sectionLinked,
  registerSave,
  getUpdatedAt,
  adoptVersion,
  onSaved,
  onContinue,
  onDirtyChange,
  onSuggestionApproved,
}: {
  batchId: string;
  item: ImportBatchItemRecord;
  sections?: ImportSectionRecord[];
  reviewerNames: Record<string, string>;
  sectionLinked: boolean;
  getUpdatedAt: () => string;
  adoptVersion: (updatedAt: string) => void;
  onSaved: (result: {
    updatedAt: string;
    reviewState?: string;
    savedQuestionId?: string | null;
    resolvedWarnings?: string[];
  }) => void;
  onContinue: () => void;
  onDirtyChange: (dirty: boolean) => void;
  registerSave: (fn: (() => void) | null) => void;
  onSuggestionApproved?: (stableKey: string, revision: string) => void;
}) {
  const t = useTranslations("admin.import");
  const extracted = item.theoryExtracted;
  const stored = item.theory;
  const [tree, setTree] = useState<TheoryContentTree>(() => correctionTree(stored ?? { prompt: "", sourceLabel: null, totalMarks: null, parts: [] }));
  const [rubric, setRubric] = useState<TheoryRubricPoint[]>(() => stored?.rubric.map((point) => ({ ...point })) ?? []);
  const [totalText, setTotalText] = useState(() => markText(stored?.totalMarks));
  const [partText, setPartText] = useState<Record<string, string>>(() => Object.fromEntries(flattenParts(stored?.parts ?? []).map((part) => [part.stableKey, markText(part.marks)])));
  const [error, setError] = useState<string | null>(null);
  const [restoreOpen, setRestoreOpen] = useState(false);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [granted, setGranted] = useState<Record<string, TheoryApproval>>({});
  const [grantedRubric, setGrantedRubric] = useState<TheoryApproval | null>(null);
  const [resolvedOverride, setResolvedOverride] = useState<string[] | null>(null);
  const [assetOverride, setAssetOverride] = useState<ImportWorkingAsset[] | null>(null);
  const [pending, startTransition] = useTransition();
  const resolvedWarnings = resolvedOverride ?? item.resolvedWarnings;
  const scopeBlocked = item.warnings.some(
    (warning) => (warning.code as string) === "prompt_answer_scope_mismatch" && !isImportWarningResolved(warning, resolvedWarnings),
  );
  const dirty = useMemo(() => {
    const storedTree = JSON.stringify(correctionTree(stored ?? tree));
    const rubricDirty = JSON.stringify(rubric) !== JSON.stringify(stored?.rubric ?? []);
    return JSON.stringify(correctionTree(tree)) !== storedTree || rubricDirty;
  }, [rubric, stored, tree]);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  const fail = (code: ImportSaveError) => setError(t(`errors.${code}` as "errors.saveFailed"));

  const stageEdits = async () => {
    let version = getUpdatedAt();
    let reviewState: ImportReviewState = item.reviewState;
    if (JSON.stringify(rubric) !== JSON.stringify(stored?.rubric ?? [])) {
      const rubricResult = await setTheoryImportRubricAction(item.id, version, rubric.filter((point) => point.pointText.trim() && point.marks > 0));
      if ("error" in rubricResult) return rubricResult;
      version = rubricResult.updatedAt;
      reviewState = rubricResult.reviewState === "approved" || rubricResult.reviewState === "saved" || rubricResult.reviewState === "pending" || rubricResult.reviewState === "excluded" ? rubricResult.reviewState : reviewState;
      adoptVersion(version);
    }
    if (JSON.stringify(correctionTree(tree)) !== JSON.stringify(correctionTree(stored ?? tree))) {
      const corrected = await correctTheoryImportItemAction(item.id, version, tree);
      if ("error" in corrected) return corrected;
      version = corrected.updatedAt;
      reviewState = corrected.reviewState === "approved" || corrected.reviewState === "saved" || corrected.reviewState === "pending" || corrected.reviewState === "excluded" ? corrected.reviewState : reviewState;
      adoptVersion(version);
    }
    return { ok: true as const, updatedAt: version, reviewState };
  };

  const reviewedWorking = (): TheoryWorkingTree => ({
    prompt: tree.prompt,
    sourceLabel: tree.sourceLabel,
    parts: tree.parts,
    suggestion: tree.suggestion,
    approvals: { ...(stored?.approvals ?? {}), ...granted },
    rubric,
    rubricApproval: grantedRubric ?? stored?.rubricApproval ?? null,
  });

  const save = (andContinue: boolean) => {
    setError(null);
    if (markDraftsInvalid(totalText, partText)) {
      setError(t("marksInvalid"));
      return;
    }
    if (scopeBlocked || !sectionLinked) {
      setError(t(scopeBlocked ? "errors.scope" : "errors.paperRequired"));
      return;
    }
    const suggestionsPending = extracted ? pendingSuggestionKeys(extracted, reviewedWorking()).length > 0 : false;
    startTransition(async () => {
      const staged = dirty ? await stageEdits() : { ok: true as const, updatedAt: getUpdatedAt(), reviewState: item.reviewState };
      if ("error" in staged) {
        fail(staged.error);
        return;
      }
      if (suggestionsPending) {
        if (dirty) onSaved({ updatedAt: staged.updatedAt, reviewState: staged.reviewState });
        setError(t("suggestionReviewRequired"));
        return;
      }
      let stamp = staged.updatedAt;
      let reviewState = staged.reviewState;
      if (reviewState !== "approved" && reviewState !== "saved") {
        const approved = await approveTheoryImportItemAction(item.id, stamp);
        if ("error" in approved) {
          fail(approved.error);
          return;
        }
        stamp = approved.updatedAt;
        reviewState = "approved";
        adoptVersion(stamp);
      }
      const saved = await saveTheoryImportItemAction(item.id, stamp);
      if ("error" in saved) {
        fail(saved.error);
        return;
      }
      onSaved({ updatedAt: saved.updatedAt, reviewState: "saved", savedQuestionId: saved.savedQuestionId });
      if (andContinue) onContinue();
    });
  };

  useEffect(() => {
    registerSave(() => save(false));
    return () => registerSave(null);
  });

  if (!stored || !extracted) return null;
  const approvalFor = (key: string) => currentSuggestionApproval(tree, granted[key] ?? stored.approvals[key], key);
  const rubricShown = currentRubricApproval(tree, rubric.filter((point) => point.pointText.trim() && point.marks > 0), grantedRubric ?? stored.rubricApproval);
  const rubricHasPoints = rubric.some((point) => point.pointText.trim() && point.marks > 0);
  const invalidMarks = markDraftsInvalid(totalText, partText);
  const conflict = invalidMarks ? null : marksConflict(tree.totalMarks, tree.parts);
  const markParts = flattenParts(tree.parts);
  const grantSuggestion = (key: string) => {
    const revision = theorySuggestionRevision(tree, key);
    setGranted((previous) => ({ ...previous, [key]: { by: "", at: "", revision } }));
    onSuggestionApproved?.(key, revision);
  };
  const partChoices = flattenParts(stored.parts);
  const unresolved = item.warnings.filter((warning) => !isImportWarningResolved(warning, resolvedWarnings));
  const unsupportedAll = item.warnings.filter((warning) => warning.code === "unsupported_content" && warning.severity === "error");
  const unsupportedOpenList = unsupportedAll.filter((warning) => !isImportWarningResolved(warning, resolvedWarnings));
  const blocking = unresolved.filter(
    (warning) =>
      warning.code !== "unsupported_content" &&
      (warning.severity === "error" || String(warning.code) === "prompt_answer_scope_mismatch"),
  );
  const generalWarnings = unresolved.filter(
    (warning) => !blocking.includes(warning) && warning.code !== "unsupported_content" && !warning.code.startsWith("missing_part_prompt_"),
  );
  const scopeOpen = item.warnings.some(
    (warning) => String(warning.code) === "prompt_answer_scope_mismatch" && !isImportWarningResolved(warning, resolvedWarnings),
  );
  const scopeConflict = theoryScopeMismatch(tree);
  const scopeChanged = extracted ? theoryScopeText(tree) !== theoryScopeText(extracted) : false;
  const savedToBank = item.reviewState === "saved" || Boolean(item.savedQuestionId);
  // Keep resolved figure cards visible with Replace until the item is saved to the bank.
  const unsupportedPanelWarnings = savedToBank ? unsupportedOpenList : unsupportedAll;
  const unsupportedOpen = unsupportedOpenList.length > 0;
  const saveDisabled = pending || scopeBlocked || !sectionLinked || invalidMarks || unsupportedOpen;
  const suggestionsOpen = pendingSuggestionKeys(extracted, reviewedWorking()).length > 0;
  const saveReason = invalidMarks
    ? t("marksInvalid")
    : unsupportedOpen
      ? t("unsupportedReplaceRequired")
      : scopeBlocked
        ? t("errors.scope")
        : !sectionLinked
          ? t("errors.paperRequired")
          : suggestionsOpen
            ? t("suggestionReviewRequired")
            : "";
  const approveReason = scopeBlocked ? t("errors.scope") : dirty ? t("saveBeforeReady") : "";
  const attachedAssets = assetOverride ?? stored.assets ?? [];

  const identity = formatItemIdentity(item, t, sections);

  const applyUnsupportedResult = (result: {
    updatedAt: string;
    reviewState?: string;
    resolvedWarnings: string[];
    asset?: ImportWorkingAsset;
  }) => {
    adoptVersion(result.updatedAt);
    setResolvedOverride(result.resolvedWarnings);
    if (result.asset) {
      setAssetOverride((previous) => {
        const base = previous ?? stored.assets ?? [];
        return [...base.filter((asset) => asset.paragraph !== result.asset!.paragraph), result.asset!];
      });
      if (result.asset.storagePath) {
        const marker = `![${result.asset.alt || "Figure"}](eps-asset:${result.asset.storagePath})`;
        setTree((current) =>
          current.prompt.includes(marker)
            ? current
            : { ...current, prompt: current.prompt.trim() ? `${current.prompt.trim()}\n\n${marker}` : marker },
        );
      }
    }
    onSaved({ updatedAt: result.updatedAt, reviewState: result.reviewState, resolvedWarnings: result.resolvedWarnings });
  };

  return (
    <div className={styles.theoryReview} data-testid="theory-review">
      <div className={styles.reviewHead}>
        <h3 data-testid="import-review-identity">{identity}</h3>
        {savedToBank ? <span className={styles.changesTag}>{t("savedToBankTag")}</span> : null}
      </div>
      {item.paperNumberOccupancy && !item.paperNumberOccupancy.contentMatch && item.duplicateDecision !== "link_existing" && item.duplicateDecision !== "new" && item.reviewState !== "saved" ? (
        <p className={styles.notice} role="alert" data-testid="theory-number-occupied">
          {t("numberOccupiedNeedsAttention")}{" "}
          <Link className={styles.metaLink} href={`${adminRoutes.questions}/${item.paperNumberOccupancy.questionId}`}>
            {t("reviewExistingQuestion")}
          </Link>
        </p>
      ) : null}
      {blocking.map((warning, index) => {
        const key = warningInstanceKey(warning, index, "blocking");
        return (
          <p key={key} className={styles.error} role="alert" data-testid={`theory-warning-${warning.code}`} data-warning-key={key}>{warning.message || warning.code}</p>
        );
      })}
      {unsupportedPanelWarnings.length ? (
        <UnsupportedContentPanel
          itemId={item.id}
          warnings={unsupportedPanelWarnings}
          resolvedWarnings={resolvedWarnings}
          assets={attachedAssets}
          locked={savedToBank || pending}
          getUpdatedAt={getUpdatedAt}
          onError={(code) => fail(code)}
          onResolved={applyUnsupportedResult}
          t={t}
        />
      ) : null}
      <section className={styles.theoryCard}>
        <header className={styles.theoryCardHead}>
          <h3>{t("questionSection")}</h3>
        </header>
        {generalWarnings.map((warning, index) => {
          const key = warningInstanceKey(warning, index, "general");
          return (
            <p key={key} className={styles.theoryNote} data-testid={`theory-warning-${warning.code}`} data-warning-key={key}>
              <span className={styles.statusTag} data-status="needs_review">{t("statuses.needs_review")}</span>
              <span>{warning.message || warning.code}</span>
            </p>
          );
        })}
        <PromptFields
          label={t("theoryPrompt")}
          extracted={extracted.prompt}
          value={tree.prompt}
          onChange={(prompt) => setTree({ ...tree, prompt })}
          testId="theory-prompt"
        />
      </section>
      {tree.parts.length ? (
        <section className={styles.theoryCard}>
          <h3>{t("partsTitle")}</h3>
          <div className={styles.theoryTree}>
            {tree.parts.map((part, index) => (
              <PartEditor
                key={part.stableKey}
                part={part}
                extracted={extracted.parts[index]}
                stored={stored}
                warnings={unresolved}
                reviewerNames={reviewerNames}
                pending={pending}
                dirty={dirty}
                depth={0}
                approvalFor={approvalFor}
                onChange={(next) => setTree({ ...tree, parts: tree.parts.map((entry, entryIndex) => entryIndex === index ? next : entry) })}
                onApprove={(stableKey) => {
                  setError(null);
                  startTransition(async () => {
                    const result = await approveTheorySuggestionAction(item.id, getUpdatedAt(), stableKey);
                    if ("error" in result) fail(result.error);
                    else {
                      grantSuggestion(stableKey);
                      onSaved({ updatedAt: result.updatedAt });
                    }
                  });
                }}
              />
            ))}
          </div>
        </section>
      ) : null}
      {extracted.suggestion || tree.suggestion || tree.parts.length === 0 ? (
        <SuggestionFields
          label="root"
          extracted={extracted.suggestion}
          value={tree.suggestion}
          approval={approvalFor("root") ?? undefined}
          reviewerNames={reviewerNames}
          disabled={pending || dirty}
          disabledReason={approveReason}
          onChange={(suggestion) => setTree({ ...tree, suggestion })}
          onApprove={() => {
            setError(null);
            startTransition(async () => {
              const result = await approveTheorySuggestionAction(item.id, getUpdatedAt(), "root");
              if ("error" in result) fail(result.error);
              else {
                grantSuggestion("root");
                onSaved({ updatedAt: result.updatedAt });
              }
            });
          }}
        />
      ) : null}
      <section className={styles.theoryCard} data-testid="theory-marks">
        <h3>{t("marksTitle")}</h3>
        <label className={styles.markRow}>
          <span>{t("totalMarks")}</span>
          <input
            className={common.input}
            inputMode="decimal"
            value={totalText}
            onChange={(event) => {
              const text = event.target.value;
              setTotalText(text);
              const parsed = draftMark(text);
              if (parsed.state === "invalid") return;
              setTree((current) => ({ ...current, totalMarks: parsed.state === "empty" ? null : parsed.marks }));
            }}
            aria-label={t("totalMarks")}
            data-testid="theory-total-marks"
          />
        </label>
        {markParts.map((part) => (
          <label key={part.stableKey} className={styles.markRow}>
            <span>{part.stableKey}</span>
            <input
              className={common.input}
              inputMode="decimal"
              value={partText[part.stableKey] ?? ""}
              onChange={(event) => {
                const text = event.target.value;
                setPartText((current) => ({ ...current, [part.stableKey]: text }));
                const parsed = draftMark(text);
                if (parsed.state === "invalid") return;
                setTree((current) => ({ ...current, parts: setPartMarks(current.parts, part.stableKey, parsed.state === "empty" ? null : parsed.marks) }));
              }}
              aria-label={t("partMarkLabel", { label: part.stableKey })}
              data-testid={`theory-part-marks-${part.stableKey}`}
            />
          </label>
        ))}
        {!invalidMarks && draftMark(totalText).state === "empty" ? <p className={styles.theoryNote}>{t("marksNotProvided")}</p> : null}
        {conflict ? <p className={styles.theoryWarn} role="status" data-testid="theory-marks-conflict">{t("marksConflict", { partSum: conflict.partSum, total: conflict.total })}</p> : null}
      </section>
      <section className={styles.theoryCard}>
        <header className={styles.theoryCardHead}>
          <h3>{t("rubricTitle")}</h3>
          {rubricHasPoints ? <ApprovalBadge approval={rubricShown} approvedLabel={t("statusApproved")} unapprovedLabel={t("statusUnapproved")} /> : null}
        </header>
        {rubricShown?.by ? <ApprovalMeta approval={rubricShown} reviewerNames={reviewerNames} /> : null}
        {rubric.length ? null : <p className={styles.theoryNote} data-compact="true">{t("noRubricProvided")}</p>}
        {rubric.map((point, index) => (
          <div key={`${point.partKey}-${index}`} className={styles.rubricRow}>
            <select
              className={common.input}
              value={point.partKey}
              onChange={(event) => setRubric(rubric.map((entry, entryIndex) => entryIndex === index ? { ...entry, partKey: event.target.value } : entry))}
              aria-label={t("rubricPart")}
            >
              <option value="">{t("rubricWholeQuestion")}</option>
              {partChoices.map((choice) => <option key={choice.stableKey} value={choice.stableKey}>{choice.label}</option>)}
            </select>
            <input
              className={common.input}
              value={point.pointText}
              onChange={(event) => setRubric(rubric.map((entry, entryIndex) => entryIndex === index ? { ...entry, pointText: event.target.value } : entry))}
              aria-label={t("rubricPoint")}
            />
            <input
              className={common.input}
              inputMode="decimal"
              value={point.marks ? String(point.marks) : ""}
              onChange={(event) => setRubric(rubric.map((entry, entryIndex) => entryIndex === index ? { ...entry, marks: Number(event.target.value) } : entry))}
              aria-label={t("rubricMarks")}
              data-testid={`theory-rubric-marks-${index}`}
            />
          </div>
        ))}
        <div className={styles.sectionActions}>
          <button type="button" className={common.buttonSecondary} onClick={() => setRubric([...rubric, { partKey: "", pointText: "", marks: 0 }])}>{t("addRubricPoint")}</button>
          {rubricHasPoints ? (
            <button
              type="button"
              className={common.buttonSecondary}
              disabled={pending}
              data-testid="theory-rubric-approve"
              onClick={() => {
                setError(null);
                startTransition(async () => {
                  const points = rubric.filter((point) => point.pointText.trim() && point.marks > 0);
                  const result = await setTheoryImportRubricAction(item.id, getUpdatedAt(), points);
                  if ("error" in result) fail(result.error);
                  else {
                    setGrantedRubric({ by: "", at: "", revision: theoryRubricRevision(tree, points) });
                    onSaved({ updatedAt: result.updatedAt });
                  }
                });
              }}
            >
              {rubricShown ? t("replaceRubric") : t("approveRubric")}
            </button>
          ) : null}
        </div>
      </section>
      {scopeOpen ? (
        <section className={styles.theoryCard} data-testid="theory-scope-review">
          <header className={styles.theoryCardHead}>
            <h3>{t("scopeReviewTitle")}</h3>
          </header>
          <p className={styles.hint}>{t("scopeReviewHelp")}</p>
          {scopeConflict ? <p className={styles.theoryWarn} role="status">{t("scopeStillConflicts")}</p> : null}
          {!scopeConflict && !scopeChanged ? <p className={styles.theoryNote}>{t("scopeUnchanged")}</p> : null}
          <div className={styles.sectionActions}>
            <button
              type="button"
              className={common.buttonSecondary}
              disabled={pending || scopeConflict || !scopeChanged}
              data-testid="theory-scope-correction"
              onClick={() => {
                setError(null);
                startTransition(async () => {
                  const staged = dirty ? await stageEdits() : { ok: true as const, updatedAt: getUpdatedAt(), reviewState: item.reviewState };
                  if ("error" in staged) {
                    fail(staged.error);
                    return;
                  }
                  const recorded = await recordTheoryScopeCorrectionAction(item.id, staged.updatedAt);
                  if ("error" in recorded) {
                    fail(recorded.error);
                    return;
                  }
                  onSaved({ updatedAt: recorded.updatedAt, reviewState: staged.reviewState });
                });
              }}
            >
              {t("scopeCorrection")}
            </button>
          </div>
        </section>
      ) : null}
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
      <div className={styles.theoryActions}>
        <button type="button" className={common.button} disabled={saveDisabled} title={saveDisabled ? saveReason : undefined} data-testid="theory-save-continue" onClick={() => save(true)}>
          {t("saveAndContinue")}
        </button>
        <button type="button" className={common.buttonSecondary} disabled={saveDisabled} title={saveDisabled ? saveReason : undefined} data-testid="theory-save" onClick={() => save(false)}>
          {t("saveItem")}
        </button>
        <ActionMenu
          label={t("moreActions")}
          trigger={<><MoreHorizontal aria-hidden="true" size={16} /> {t("moreActions")}</>}
          items={[
            {
              key: "restore",
              label: t("restoreExtracted"),
              hint: savedToBank ? t("resetTheorySaved") : t("restoreExtractedHelp"),
              disabled: pending || savedToBank,
              onSelect: () => {
                setRestoreError(null);
                setRestoreOpen(true);
              },
            },
            {
              key: "remove",
              label: t("removeFromImport"),
              hint: t("removeFromImportHelp"),
              tone: "danger",
              disabled: pending,
              onSelect: () => setRemoveOpen(true),
            },
          ]}
        />
        {saveReason ? <p className={styles.theoryActionNote}>{saveReason}</p> : null}
      </div>
      <ConfirmDialog
        open={restoreOpen}
        title={t("restoreExtracted")}
        description={t("restoreExtractedConfirm")}
        cancelLabel={t("removeCancel")}
        confirmLabel={t("restoreExtractedAction")}
        pending={pending}
        error={restoreError}
        confirmTestId="theory-reset"
        onCancel={() => setRestoreOpen(false)}
        onConfirm={() => {
          setError(null);
          setRestoreError(null);
          startTransition(async () => {
            const result = await resetTheoryImportItemAction(item.id, getUpdatedAt());
            if ("error" in result) {
              setRestoreError(t(`errors.${result.error}` as "errors.saveFailed"));
              return;
            }
            if (extracted) {
              setTree(correctionTree(extracted));
              setPartText(Object.fromEntries(flattenParts(extracted.parts).map((part) => [part.stableKey, markText(part.marks)])));
            }
            setRubric([]);
            setGranted({});
            setGrantedRubric(null);
            setTotalText(markText(extracted?.totalMarks));
            setRestoreOpen(false);
            onSaved({ updatedAt: result.updatedAt, reviewState: "pending", savedQuestionId: null });
          });
        }}
      />
      <ImportItemRemovalDialog batchId={batchId} itemId={item.id} open={removeOpen} onClose={() => setRemoveOpen(false)} />
    </div>
  );
}

function markDraftsInvalid(totalText: string, partText: Record<string, string>) {
  return draftMark(totalText).state === "invalid" || Object.values(partText).some((text) => draftMark(text).state === "invalid");
}

function markText(value: number | null | undefined) {
  return value == null ? "" : String(value);
}

function PartEditor({
  part,
  extracted,
  stored,
  warnings,
  reviewerNames,
  pending,
  dirty,
  depth,
  approvalFor,
  onChange,
  onApprove,
}: {
  part: TheoryContentPart;
  extracted?: TheoryContentPart;
  stored: TheoryWorkingTree;
  warnings: ImportBatchItemRecord["warnings"];
  reviewerNames: Record<string, string>;
  pending: boolean;
  dirty: boolean;
  depth: number;
  approvalFor: (key: string) => TheoryApproval | null;
  onChange: (part: TheoryContentPart) => void;
  onApprove: (stableKey: string) => void;
}) {
  const t = useTranslations("admin.import");
  const warningCode = `missing_part_prompt_${part.stableKey.replace(/[^a-z0-9]+/gi, "_")}`;
  const warning = warnings.find((entry) => entry.code === warningCode);
  return (
    <article className={styles.theoryPart} data-depth={depth} data-testid={`theory-part-${part.stableKey}`}>
      <header className={styles.theoryCardHead}>
        <h3>{part.stableKey}</h3>
        {warning ? <span className={styles.statusTag} data-status="needs_review">{t("statuses.needs_review")}</span> : null}
      </header>
      {warning ? <p className={styles.theoryNote} data-testid={`theory-warning-${warning.code}`}><span>{warning.message || warning.code}</span></p> : null}
      <PromptFields
        label={t("theoryPrompt")}
        extracted={extracted?.prompt ?? ""}
        value={part.prompt}
        onChange={(prompt) => onChange({ ...part, prompt })}
        testId={`theory-part-prompt-${part.stableKey}`}
      />
      {extracted?.suggestion || part.suggestion ? (
        <SuggestionFields
          label={part.stableKey}
          extracted={extracted?.suggestion}
          value={part.suggestion}
          approval={approvalFor(part.stableKey) ?? undefined}
          reviewerNames={reviewerNames}
          disabled={pending || dirty}
          disabledReason={dirty ? t("saveBeforeReady") : ""}
          onChange={(suggestion) => onChange({ ...part, suggestion })}
          onApprove={() => onApprove(part.stableKey)}
        />
      ) : null}
      {part.parts.length ? (
        <div className={styles.theoryTree}>
          {part.parts.map((child, index) => (
            <PartEditor
              key={child.stableKey}
              part={child}
              extracted={extracted?.parts[index]}
              stored={stored}
              warnings={warnings}
              reviewerNames={reviewerNames}
              pending={pending}
              dirty={dirty}
              depth={depth + 1}
              approvalFor={approvalFor}
              onChange={(next) => onChange({ ...part, parts: part.parts.map((entry, entryIndex) => entryIndex === index ? next : entry) })}
              onApprove={onApprove}
            />
          ))}
        </div>
      ) : null}
    </article>
  );
}

function PromptFields({
  label,
  extracted,
  value,
  onChange,
  testId,
}: {
  label: string;
  extracted: string;
  value: string;
  onChange: (value: string) => void;
  testId: string;
}) {
  const t = useTranslations("admin.import");
  return (
    <div className={styles.theoryFields}>
      <p className={styles.fieldLabel}>{t("originalPrompt")}</p>
      <pre className={styles.theoryOriginal}>{extracted}</pre>
      <label>
        <span className={common.label}>{label}</span>
        <textarea className={common.textarea} value={value} onChange={(event) => onChange(event.target.value)} data-testid={testId} rows={3} />
      </label>
    </div>
  );
}

function SuggestionFields({
  label,
  extracted,
  value,
  approval,
  reviewerNames,
  disabled,
  disabledReason,
  onChange,
  onApprove,
}: {
  label: string;
  extracted?: TheorySuggestionContent;
  value?: TheorySuggestionContent;
  approval?: TheoryWorkingTree["approvals"][string];
  reviewerNames: Record<string, string>;
  disabled: boolean;
  disabledReason: string;
  onChange: (suggestion?: TheorySuggestionContent) => void;
  onApprove: () => void;
}) {
  const t = useTranslations("admin.import");
  const extractedText = blocksText(extracted);
  const workingText = blocksText(value);
  if (!extracted && !value) {
    return (
      <section className={styles.theoryCard} data-testid={`theory-suggestion-${label}`}>
        <h3>{t("suggestionExtracted")}</h3>
        <p className={styles.hint}>{t("suggestionMissing")}</p>
      </section>
    );
  }
  return (
    <section className={styles.theoryCard} data-testid={`theory-suggestion-${label}`}>
      <header className={styles.theoryCardHead}>
        <h3>{t("suggestionExtracted")}</h3>
        <div className={styles.approvalLine}>
          <ApprovalBadge approval={approval} approvedLabel={t("statusApproved")} unapprovedLabel={t("suggestionReviewRequired")} phrase />
          {approval?.by ? <ApprovalMeta approval={approval} reviewerNames={reviewerNames} /> : null}
        </div>
      </header>
      {extractedText && extractedText !== workingText ? <pre className={styles.theoryOriginal}>{extractedText}</pre> : null}
      <div className={styles.theoryFields}>
        {(value?.blocks ?? []).map((block, index) => (
          <textarea
            key={index}
            className={common.textarea}
            value={block.text}
            onChange={(event) => onChange({
              blocks: (value?.blocks ?? []).map((entry, entryIndex) => entryIndex === index ? { text: event.target.value } : entry),
            })}
            data-testid={`theory-suggestion-text-${label}-${index}`}
            rows={4}
          />
        ))}
        {!value?.blocks.length && extractedText ? <pre className={styles.theoryOriginal}>{extractedText}</pre> : null}
      </div>
      {extracted && !approval ? (
        <button type="button" className={common.buttonSecondary} disabled={disabled} title={disabled ? disabledReason : undefined} data-testid={`theory-approve-suggestion-${label}`} onClick={onApprove}>
          {t("approveSuggestion")}
        </button>
      ) : null}
    </section>
  );
}

function ApprovalBadge({
  approval,
  approvedLabel,
  unapprovedLabel,
  phrase = false,
}: {
  approval?: { by: string; at: string; revision: string } | null;
  approvedLabel: string;
  unapprovedLabel: string;
  phrase?: boolean;
}) {
  return <span className={styles.statusTag} data-kind="theory" data-status={approval ? "saved" : "needs_review"} data-phrase={phrase && !approval ? "" : undefined}>{approval ? approvedLabel : unapprovedLabel}</span>;
}

function ApprovalMeta({
  approval,
  reviewerNames,
}: {
  approval: { by: string; at: string; revision: string };
  reviewerNames: Record<string, string>;
}) {
  const when = formatWhen(approval.at);
  const name = reviewerNames[approval.by];
  return <p className={styles.theoryMeta} data-testid="theory-approval">{name ? `${name} · ${when}` : when}</p>;
}

function blocksText(value?: TheorySuggestionContent) {
  return (value?.blocks ?? []).map((block) => block.text).join("\n");
}

function flattenParts(parts: TheoryContentPart[]): TheoryContentPart[] {
  return parts.flatMap((part) => [part, ...flattenParts(part.parts)]);
}

function formatWhen(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function UnsupportedContentPanel({
  itemId,
  warnings,
  resolvedWarnings,
  assets,
  locked,
  getUpdatedAt,
  onError,
  onResolved,
  t,
}: {
  itemId: string;
  warnings: ImportBatchItemRecord["warnings"];
  resolvedWarnings: string[];
  assets: ImportWorkingAsset[];
  locked: boolean;
  getUpdatedAt: () => string;
  onError: (code: ImportSaveError) => void;
  onResolved: (result: {
    updatedAt: string;
    reviewState?: string;
    resolvedWarnings: string[];
    asset?: ImportWorkingAsset;
  }) => void;
  t: ReturnType<typeof useTranslations<"admin.import">>;
}) {
  const [pending, startTransition] = useTransition();
  const [previews, setPreviews] = useState<Record<number, string>>({});
  const [enlarged, setEnlarged] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const next: Record<number, string> = {};
      for (const warning of warnings) {
        for (const paragraph of warningParagraphs(warning)) {
          const attached = assets.find((asset) => asset.paragraph === paragraph && asset.storagePath);
          if (attached?.storagePath) {
            const { signImportAssetAction } = await import("@/lib/import/import-batch-actions");
            const signed = await signImportAssetAction(attached.storagePath);
            if (!cancelled && signed && "url" in signed) next[paragraph] = signed.url;
            continue;
          }
          const recovered = await previewTheoryUnsupportedRecoveredAction(itemId, paragraph);
          if (!cancelled && recovered && "url" in recovered) next[paragraph] = recovered.url;
        }
      }
      if (!cancelled) setPreviews((previous) => ({ ...previous, ...next }));
    })();
    return () => {
      cancelled = true;
    };
  }, [itemId, warnings, assets]);

  return (
    <section className={styles.theoryCard} data-testid="theory-unsupported-panel" id="theory-unsupported-panel">
      <header className={styles.theoryCardHead}>
        <h3>{t("unsupportedReplaceTitle")}</h3>
      </header>
      <p className={styles.hint}>{t("unsupportedReplaceHelp")}</p>
      <ul className={styles.assetList}>
        {warnings.map((warning, index) => {
          const paragraphs = warningParagraphs(warning);
          const paragraph = paragraphs[0];
          const key = warningInstanceKey(warning, index, "unsupported");
          const resolved = isImportWarningResolved(warning, resolvedWarnings);
          const preview = paragraph != null ? previews[paragraph] : null;
          const attached = paragraph != null ? assets.find((asset) => asset.paragraph === paragraph) : null;
          const uploadReplacement = (file: File) => {
            if (paragraph == null) return;
            const fd = new FormData();
            fd.set("file", file);
            startTransition(async () => {
              const result = await attachTheoryUnsupportedReplacementAction(itemId, getUpdatedAt(), paragraph, fd);
              if ("error" in result) onError(result.error);
              else {
                if (result.previewUrl) setPreviews((current) => ({ ...current, [paragraph]: result.previewUrl! }));
                onResolved(result);
              }
            });
          };
          return (
            <li key={key} className={styles.assetCard} data-testid={`theory-unsupported-${paragraph ?? index}`} data-warning-key={key}>
              {paragraph != null ? (
                <h4 className={styles.theoryMeta} data-testid={`theory-unsupported-label-${paragraph}`}>
                  {t("unsupportedParagraphLabel", { paragraph })}
                </h4>
              ) : null}
              {!resolved ? <p className={styles.error} role="alert">{warning.message || warning.code}</p> : null}
              {resolved ? (
                <p className={styles.theoryNote}>
                  <span className={styles.statusTag} data-status="saved">{t("unsupportedResolved")}</span>
                  {attached?.staffReplacement ? ` · ${t("assetReplaced")}` : attached?.recovered ? ` · ${t("assetRecovered")}` : null}
                </p>
              ) : null}
              {preview ? (
                <button
                  type="button"
                  className={styles.assetThumb}
                  onClick={() => setEnlarged(preview)}
                  aria-label={t("assetEnlarge")}
                  data-testid={`theory-unsupported-preview-${paragraph}`}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={preview} alt={attached?.alt || t("assetsTitle")} />
                </button>
              ) : (
                <p className={styles.hint}>{t("unsupportedPreviewPending")}</p>
              )}
              {paragraph != null && !locked ? (
                <div className={styles.sectionActions}>
                  {resolved ? (
                    <label className={styles.confirmCheck}>
                      <span>{t("unsupportedReplaceAgain")}</span>
                      <input
                        type="file"
                        accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
                        disabled={pending}
                        data-testid={`theory-unsupported-replace-${paragraph}`}
                        onChange={(event) => {
                          const file = event.currentTarget.files?.[0];
                          event.currentTarget.value = "";
                          if (file) uploadReplacement(file);
                        }}
                      />
                    </label>
                  ) : (
                    <>
                      <label className={styles.confirmCheck}>
                        <span>{t("unsupportedUploadLabel")}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/gif,image/bmp,image/webp,.png,.jpg,.jpeg,.gif,.bmp,.webp"
                          disabled={pending}
                          data-testid={`theory-unsupported-upload-${paragraph}`}
                          onChange={(event) => {
                            const file = event.currentTarget.files?.[0];
                            event.currentTarget.value = "";
                            if (file) uploadReplacement(file);
                          }}
                        />
                      </label>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`theory-unsupported-adopt-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await adoptTheoryRecoveredUnsupportedAction(itemId, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else {
                              if (result.previewUrl) setPreviews((current) => ({ ...current, [paragraph]: result.previewUrl! }));
                              onResolved(result);
                            }
                          });
                        }}
                      >
                        {t("unsupportedAdoptRecovered")}
                      </button>
                      <button
                        type="button"
                        className={common.buttonSecondary}
                        disabled={pending}
                        data-testid={`theory-unsupported-blank-${paragraph}`}
                        onClick={() => {
                          startTransition(async () => {
                            const result = await resolveTheoryUnsupportedBlankAction(itemId, getUpdatedAt(), paragraph);
                            if ("error" in result) onError(result.error);
                            else onResolved(result);
                          });
                        }}
                      >
                        {t("unsupportedBlankSheet")}
                      </button>
                    </>
                  )}
                </div>
              ) : null}
              {paragraph != null ? (
                <p className={styles.hint} hidden>
                  {unsupportedContentResolutionKey(paragraph)}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {enlarged ? (
        <div className={styles.assetLightbox} role="dialog" aria-modal="true" aria-label={t("assetEnlarge")}>
          <button type="button" className={common.buttonSecondary} onClick={() => setEnlarged(null)}>
            {t("assetClose")}
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enlarged} alt="" />
        </div>
      ) : null}
    </section>
  );
}
