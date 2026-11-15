import { looksLikeTheoryPrompt } from "./docx/content-kinds.ts";
import type { PaperExtractionResult } from "./docx/paper.ts";
import { paperHasTheorySection } from "./theory-stage.ts";

function confirmationText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

function asOptionList(options: unknown): { label: string; text?: string }[] | null {
  if (!Array.isArray(options)) return null;
  return options as { label: string; text?: string }[];
}

/** Stable identity across objective/theory sections that reuse source numbers. */
export function importClassificationKey(input: {
  itemKind?: "objective" | "theory" | null;
  sourceNumber: number | null;
  sequence: number;
  questionText?: string | null;
  prompt?: string | null;
}): string {
  const n = input.sourceNumber ?? input.sequence;
  if (input.itemKind === "theory") return `theory:${n}`;
  const text = `${input.questionText ?? ""} ${input.prompt ?? ""}`.trim();
  if (looksLikeMisclassifiedTheory(text)) return `theory:${n}`;
  return `objective:${n}`;
}

/** Theory prompts staged through the legacy flat objective extractor. */
export function looksLikeMisclassifiedTheory(text: string): boolean {
  const plain = text.replace(/\*+/g, "").replace(/\s+/g, " ").trim();
  if (!plain) return false;
  if (/^\([a-z]\)\s+/i.test(plain)) return true;
  if (looksLikeTheoryPrompt(plain)) return true;
  return false;
}

export function batchNeedsMixedPaperRecovery(input: {
  paper: PaperExtractionResult;
  sectionCount: number;
  theoryItemCount: number;
  items: { itemKind?: "objective" | "theory" | null; questionText?: string | null }[];
}): boolean {
  if (!paperHasTheorySection(input.paper)) return false;
  const plannedTheory = input.paper.summary.theoryQuestions;
  // Re-stage when the current extractor finds more theory items than the batch holds
  // (e.g. QUESTION 1–3 previously swallowed into section shared text).
  if (plannedTheory > input.theoryItemCount) return true;
  if (input.theoryItemCount > 0 && input.sectionCount > 0) {
    return input.items.some(
      (item) => item.itemKind !== "theory" && looksLikeMisclassifiedTheory(item.questionText ?? ""),
    );
  }
  if (input.sectionCount === 0) return true;
  return input.items.some(
    (item) => item.itemKind !== "theory" && looksLikeMisclassifiedTheory(item.questionText ?? ""),
  );
}

/**
 * True when every option has a non-empty label and normalised labels are unique.
 * Safely rejects non-arrays, null, missing labels, and duplicates.
 */
export function optionLabelsUnique(options: unknown): boolean {
  const list = asOptionList(options);
  if (!list || list.length === 0) return false;
  const seen = new Set<string>();
  for (const option of list) {
    if (!option || typeof option !== "object") return false;
    const label = String((option as { label?: unknown }).label ?? "")
      .trim()
      .toUpperCase();
    if (!label) return false;
    if (seen.has(label)) return false;
    seen.add(label);
  }
  return true;
}

/** True when exactly one option row matches the selected label. */
export function selectedOptionUnambiguous(
  options: unknown,
  correctOptionLabel: string | null | undefined,
): boolean {
  const list = asOptionList(options);
  if (!list) return false;
  const selected = (correctOptionLabel ?? "").trim().toUpperCase();
  if (!selected) return false;
  return (
    list.filter((option) => {
      if (!option || typeof option !== "object") return false;
      return (
        String((option as { label?: unknown }).label ?? "")
          .trim()
          .toUpperCase() === selected
      );
    }).length === 1
  );
}

/** Preview/apply token bound to the proposal fingerprint (full payload + revisions). */
export function mixedRecoveryPreviewFingerprint(proposalFingerprint: string): string {
  return `mixed-recovery:${proposalFingerprint}`;
}

const MIXED_RECOVERY_FP = /^mixed-recovery:([a-f0-9]{64})$/;

export function parseMixedRecoveryFingerprint(value: string | null | undefined): {
  proposalFingerprint: string;
} | null {
  if (!value) return null;
  const match = MIXED_RECOVERY_FP.exec(value);
  if (!match) return null;
  return { proposalFingerprint: match[1] };
}

export type PreservedImportSnapshot = {
  key: string;
  workingQuestionText: string;
  workingExplanation: string | null;
  correctOptionLabel: string | null;
  options: { label: string; text: string }[];
  answerConfirmed: boolean;
  savedQuestionId: string | null;
  reviewState: string;
  staffEdited: boolean;
};

export function snapshotImportItemForRecovery(item: {
  itemKind?: "objective" | "theory" | null;
  sourceNumber: number | null;
  sequence: number;
  working: {
    questionText: string;
    explanation: string | null;
    correctOptionLabel: string | null;
    options: { label: string; text: string }[];
  };
  extracted: { questionText?: string; explanation?: string | null; answer?: { label?: string | null } | null };
  answerConfirmed: boolean;
  savedQuestionId: string | null;
  reviewState: string;
}): PreservedImportSnapshot {
  const key = importClassificationKey({
    itemKind: item.itemKind,
    sourceNumber: item.sourceNumber,
    sequence: item.sequence,
    questionText: item.working.questionText,
  });
  const extractedText = item.extracted.questionText ?? "";
  const staffEdited =
    confirmationText(item.working.questionText) !== confirmationText(extractedText) ||
    confirmationText(item.working.explanation ?? "") !== confirmationText(item.extracted.explanation ?? "");
  return {
    key,
    workingQuestionText: item.working.questionText,
    workingExplanation: item.working.explanation,
    correctOptionLabel: item.working.correctOptionLabel,
    options: item.working.options ?? [],
    answerConfirmed: item.answerConfirmed,
    savedQuestionId: item.savedQuestionId,
    reviewState: item.reviewState,
    staffEdited,
  };
}

/** Snapshots captured before preview that must survive delete/restage. */
export function preservedEditsForRecovery(snapshots: PreservedImportSnapshot[]) {
  return snapshots
    .filter((snap) => snap.staffEdited)
    .map((snap) => ({
      key: snap.key,
      workingQuestionText: snap.workingQuestionText,
      workingExplanation: snap.workingExplanation,
      correctOptionLabel: snap.correctOptionLabel,
      options: snap.options,
      staffEdited: true,
    }));
}

/** Linked bank rows cannot use destructive mixed restage; they need the supported reparse path. */
export function mixedRecoveryBlockedByLinkedItems(
  rows: { reviewState?: string | null; savedQuestionId?: string | null }[],
): boolean {
  return rows.some((row) => row.reviewState === "saved" || Boolean(row.savedQuestionId));
}
