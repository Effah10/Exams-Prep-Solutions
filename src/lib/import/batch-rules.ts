import type { ExtractedQuestion, ExtractionResult } from "@/lib/import/docx/extract";
import type { QuestionDifficulty } from "@/lib/content/question-rules";

export const EXTRACTOR_VERSION = "docx-1";
export const IMPORT_BUCKET = "question-imports";
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;

export type ImportBatchStatus = "uploaded" | "extracted" | "failed" | "in_review" | "completed" | "abandoned";
export type ImportReviewState = "pending" | "approved" | "excluded" | "saved";
export type ImportDuplicateDecision = "new" | "link_existing";
export type ImportUiStatus = "needs_review" | "ready" | "saved" | "skipped";

export type ImportWorkingOption = { label: string; text: string };
export type ImportWorking = {
  questionText: string;
  options: ImportWorkingOption[];
  correctOptionLabel: string | null;
  explanation: string | null;
  topicId: string | null;
  difficulty: QuestionDifficulty | null;
  sourceLabel: string | null;
};

export type ImportDuplicateMatch = {
  targetType: "bank_question" | "import_item";
  questionId?: string;
  itemId?: string;
  preview: string;
  kind: "exact" | "possible" | "batch_exact";
  score?: number;
};

export type ImportReviewHistoryEntry = {
  at: string;
  by: string;
  kind:
    | "answer_confirmed"
    | "bulk_confirm"
    | "correction"
    | "duplicate_decision"
    | "approved"
    | "excluded"
    | "warning_resolved";
  note?: string;
};

export function workingFromExtracted(question: ExtractedQuestion): ImportWorking {
  const candidate = question.answer.status === "candidate" ? question.answer.label : null;
  return {
    questionText: question.questionText,
    options: question.options.map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation,
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel,
  };
}

export function importUiStatus(item: {
  reviewState: ImportReviewState;
  answerConfirmed: boolean;
}): ImportUiStatus {
  if (item.reviewState === "saved") return "saved";
  if (item.reviewState === "excluded") return "skipped";
  if (item.reviewState === "approved" && item.answerConfirmed) return "ready";
  return "needs_review";
}

export function hasBlockingImportWarnings(
  warnings: ExtractedQuestion["warnings"],
  resolvedWarnings: string[],
): boolean {
  const resolved = new Set(resolvedWarnings);
  return warnings.some((warning) => warning.severity === "error" && !resolved.has(warning.code));
}

export function canBulkConfirmAnswer(question: ExtractedQuestion): boolean {
  return (
    question.reviewStatus === "needs_confirmation" &&
    question.answer.status === "candidate" &&
    question.options.length >= 2 &&
    question.warnings.every((warning) => warning.severity !== "error")
  );
}

export function canApproveItem(item: {
  reviewState: ImportReviewState;
  answerConfirmed: boolean;
  duplicateDecision: ImportDuplicateDecision | null;
  linkedQuestionId: string | null;
  duplicateMatches: ImportDuplicateMatch[];
  warnings: ExtractedQuestion["warnings"];
  resolvedWarnings: string[];
  working: ImportWorking;
}): boolean {
  if (item.reviewState === "saved" || item.reviewState === "excluded") return false;
  if (!item.answerConfirmed) return false;
  if (hasBlockingImportWarnings(item.warnings, item.resolvedWarnings)) return false;
  if (item.duplicateMatches.length > 0 && !item.duplicateDecision) return false;
  if (item.duplicateDecision === "link_existing" && !item.linkedQuestionId) return false;
  if (item.duplicateDecision !== "link_existing") {
    const label = item.working.correctOptionLabel?.trim().toUpperCase();
    if (!label) return false;
    if (!item.working.options.some((option) => option.label.toUpperCase() === label)) return false;
  }
  return true;
}

export function isExplanationWarning(code: string) {
  return code === "missing_explanation" || code.startsWith("explanation_");
}

export function batchProgress(items: { reviewState: ImportReviewState; answerConfirmed: boolean }[]) {
  const saved = items.filter((item) => item.reviewState === "saved").length;
  const skipped = items.filter((item) => item.reviewState === "excluded").length;
  const ready = items.filter((item) => importUiStatus({ reviewState: item.reviewState, answerConfirmed: item.answerConfirmed }) === "ready").length;
  const needs = items.length - saved - skipped - ready;
  return { total: items.length, saved, skipped, ready, needs };
}

export function summarizeExtraction(result: ExtractionResult) {
  return {
    paragraphs: result.summary.paragraphs,
    questions: result.summary.questions,
    options: result.summary.options,
    byStatus: result.summary.byStatus,
    missingExplanations: result.summary.missingExplanations,
  };
}

export function normalizeImportText(value: string) {
  return value
    .toLowerCase()
    .replace(/\*\*|__|\*|_/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function optionSignature(options: ImportWorkingOption[]) {
  return [...options]
    .map((option) => `${option.label}:${normalizeImportText(option.text)}`)
    .sort()
    .join("|");
}

export function exactDuplicateKey(subjectId: string, questionText: string, options: ImportWorkingOption[]) {
  return `${subjectId}::${normalizeImportText(questionText)}::${optionSignature(options)}`;
}
