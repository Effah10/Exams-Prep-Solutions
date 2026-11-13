import { looksLikeTheoryPrompt } from "./docx/content-kinds.ts";
import type { PaperExtractionResult } from "./docx/paper.ts";
import { paperHasTheorySection } from "./theory-stage.ts";

function confirmationText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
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
  if (input.theoryItemCount > 0 && input.sectionCount > 0) return false;
  if (input.sectionCount === 0) return true;
  return input.items.some(
    (item) => item.itemKind !== "theory" && looksLikeMisclassifiedTheory(item.questionText ?? ""),
  );
}

export function optionLabelsUnique(options: { label: string; text?: string }[]): boolean {
  const seen = new Set<string>();
  for (const option of options) {
    const label = option.label.trim().toUpperCase();
    if (!label) return false;
    if (seen.has(label)) return false;
    seen.add(label);
  }
  return options.length > 0;
}

/** True when exactly one option row matches the selected label. */
export function selectedOptionUnambiguous(
  options: { label: string; text?: string }[],
  correctOptionLabel: string | null | undefined,
): boolean {
  const selected = (correctOptionLabel ?? "").trim().toUpperCase();
  if (!selected) return false;
  return options.filter((option) => option.label.trim().toUpperCase() === selected).length === 1;
}

export type PreservedImportSnapshot = {
  key: string;
  workingQuestionText: string;
  workingExplanation: string | null;
  correctOptionLabel: string | null;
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
    answerConfirmed: item.answerConfirmed,
    savedQuestionId: item.savedQuestionId,
    reviewState: item.reviewState,
    staffEdited,
  };
}
