import type { ExtractedQuestion, ExtractionResult } from "./docx/extract.ts";
import type { QuestionDifficulty } from "../content/question-rules.ts";
import { isImportWarningResolved } from "./warning-identity.ts";
import { optionLabelsUnique, selectedOptionUnambiguous } from "./mixed-recovery.ts";

export const EXTRACTOR_VERSION = "docx-1";
export const IMPORT_BUCKET = "question-imports";
/** DOCX and default server-action body uploads. */
export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
/** Individual PDFs via private storage (not a 200 MB request body). */
export const MAX_IMPORT_PDF_BYTES = 20 * 1024 * 1024;

export type ImportBatchStatus = "uploaded" | "extracted" | "failed" | "in_review" | "completed" | "abandoned";
export type ImportReviewState = "pending" | "approved" | "excluded" | "saved";
export type ImportDuplicateDecision = "new" | "link_existing";
export type ImportUiStatus = "needs_review" | "ready" | "saved" | "skipped";
export const IMPORT_UI_STATUSES: readonly ImportUiStatus[] = ["needs_review", "ready", "saved", "skipped"];

export type ImportWorkingOption = { label: string; text: string };
export type ImportWorkingAsset = {
  id: string;
  paragraph: number;
  role: "question" | "explanation" | "shared";
  alt: string;
  mime: string;
  sourcePath: string;
  storagePath: string | null;
  recovered: boolean;
  staffReplacement?: boolean;
};
export type ImportWorking = {
  questionText: string;
  options: ImportWorkingOption[];
  correctOptionLabel: string | null;
  explanation: string | null;
  topicId: string | null;
  difficulty: QuestionDifficulty | null;
  sourceLabel: string | null;
  /** Staff-only label; answer-key matching always uses source_number. */
  displayNumber?: number | null;
  /** Section or item instructions prepended in review (working-only). */
  sectionPreamble?: string | null;
  assets?: ImportWorkingAsset[];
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
    | "restored"
    | "warning_resolved";
  note?: string;
};

export function workingFromExtracted(question: ExtractedQuestion): ImportWorking {
  const candidate = question.answer.status === "candidate" ? question.answer.label : null;
  const assets = (question.assets ?? [])
    .filter((asset) => asset.recoverable)
    .map((asset) => ({
      id: asset.key,
      paragraph: asset.paragraph,
      role: asset.role,
      alt: asset.alt,
      mime: asset.mime,
      sourcePath: asset.path,
      storagePath: null as string | null,
      recovered: true,
    }));
  return {
    questionText: question.questionText,
    options: question.options.map((option) => ({ label: option.label, text: option.text })),
    correctOptionLabel: candidate,
    explanation: question.explanation,
    topicId: null,
    difficulty: null,
    sourceLabel: question.sourceLabel,
    ...(assets.length ? { assets } : {}),
  };
}

export function itemHeldForReview(history: { kind: string }[], reviewState: ImportReviewState) {
  return reviewState === "pending" && history.at(-1)?.kind === "held";
}

export type ImportStatusInput = {
  reviewState: ImportReviewState;
  answerConfirmed: boolean;
  warnings: { code: string; severity: string }[];
  resolvedWarnings: string[];
  duplicateMatches: unknown[];
  duplicateDecision: ImportDuplicateDecision | null;
  linkedQuestionId: string | null;
  working: { correctOptionLabel: string | null; options?: { label: string; text?: string }[] };
  itemKind?: "objective" | "theory" | null;
  theoryCanSave?: boolean;
};

/** Mirrors v_ready in public.admin_save_import_item, apart from the linked paper. */
export function importItemReadyToSave(item: ImportStatusInput) {
  if (item.reviewState === "saved" || item.reviewState === "excluded") return false;
  if (!item.answerConfirmed) return false;
  if (!optionLabelsUnique(item.working.options ?? [])) return false;
  if (!selectedOptionUnambiguous(item.working.options ?? [], item.working.correctOptionLabel)) return false;
  const hasAnswer = Boolean((item.working.correctOptionLabel ?? "").trim());
  // Absent explanations are optional. Mismatch / displacement explanation warnings still need review.
  // missing_answer_candidate is cleared once a valid answer is selected.
  const blocked = item.warnings.some(
    (warning) =>
      !isImportWarningResolved(warning, item.resolvedWarnings) &&
      !(warning.code === "missing_answer_candidate" && hasAnswer) &&
      warning.code !== "manual_numbering" &&
      (warning.severity === "error" || isReviewConfirmationWarning(warning.code, warning.severity)),
  );
  if (blocked) return false;
  if (item.duplicateMatches.length > 0) {
    const decided = item.duplicateDecision === "new" || (item.duplicateDecision === "link_existing" && Boolean(item.linkedQuestionId));
    if (!decided) return false;
  }
  return Boolean((item.working.correctOptionLabel ?? "").trim());
}

export function importUiStatus(item: ImportStatusInput): ImportUiStatus {
  if (item.reviewState === "saved") return "saved";
  if (item.reviewState === "excluded") return "skipped";
  if (item.itemKind === "theory") return item.theoryCanSave ? "ready" : "needs_review";
  return importItemReadyToSave(item) ? "ready" : "needs_review";
}

/**
 * Mirrors public.import_batch_has_blocking_warnings (migration 109).
 * Errors block (except missing_answer_candidate). Unresolved explanation mismatch /
 * displacement warnings also block so publication cannot skip intended review.
 */
export function hasBlockingImportWarnings(
  warnings: ExtractedQuestion["warnings"],
  resolvedWarnings: string[],
  _selectedAnswer?: string | null,
): boolean {
  return warnings.some(
    (warning) =>
      !isImportWarningResolved(warning, resolvedWarnings) &&
      warning.code !== "missing_answer_candidate" &&
      warning.code !== "manual_numbering" &&
      (warning.severity === "error" || isReviewConfirmationWarning(warning.code, warning.severity)),
  );
}

export function canBulkConfirmAnswer(question: ExtractedQuestion): boolean {
  return (
    question.reviewStatus === "needs_confirmation" &&
    question.answer.status === "candidate" &&
    question.options.length >= 2 &&
    question.warnings.every((warning) => warning.severity !== "error")
  );
}

/** Mirrors public.import_working_matches_extracted_candidate for client eligibility. */
export function workingMatchesExtractedCandidate(working: ImportWorking, extracted: ExtractedQuestion): boolean {
  if (extracted.reviewStatus !== "needs_confirmation") return false;
  if (extracted.answer?.status !== "candidate") return false;
  const candidate = (extracted.answer.label ?? "").trim().toUpperCase();
  if (!candidate) return false;
  if ((working.correctOptionLabel ?? "").trim().toUpperCase() !== candidate) return false;
  if (confirmationTextWithoutAssetMarkers(working.questionText) !== confirmationTextWithoutAssetMarkers(extracted.questionText)) return false;
  if (working.options.length !== extracted.options.length) return false;
  for (const extOpt of extracted.options) {
    const label = extOpt.label.toUpperCase();
    const workOpt = working.options.find((option) => option.label.toUpperCase() === label);
    if (!workOpt) return false;
    if (confirmationText(workOpt.text) !== confirmationText(extOpt.text)) return false;
  }
  return true;
}

export type ImportBulkConfirmItem = {
  reviewState: ImportReviewState;
  answerConfirmed: boolean;
  working: ImportWorking;
  extracted: ExtractedQuestion;
  warnings: ExtractedQuestion["warnings"];
  resolvedWarnings: string[];
  itemKind?: "objective" | "theory" | null;
};

export function canBulkConfirmImportItem(item: ImportBulkConfirmItem): boolean {
  if (item.itemKind === "theory") return false;
  if (item.reviewState === "saved" || item.reviewState === "excluded") return false;
  if (item.answerConfirmed) return false;
  if (item.extracted.options.length < 2) return false;
  if (!optionLabelsUnique(item.working.options) || !optionLabelsUnique(item.extracted.options)) return false;
  if (!selectedOptionUnambiguous(item.working.options, item.working.correctOptionLabel)) return false;
  if (item.extracted.answer?.status !== "candidate") return false;
  if (!workingMatchesExtractedCandidate(item.working, item.extracted)) return false;
  if (hasBlockingImportWarnings(item.warnings, item.resolvedWarnings)) return false;
  return true;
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
    if (!optionLabelsUnique(item.working.options)) return false;
    if (!selectedOptionUnambiguous(item.working.options, item.working.correctOptionLabel)) return false;
  }
  return true;
}

export function isExplanationWarning(code: string) {
  return code === "missing_explanation" || code.startsWith("explanation_");
}

/** Explanation exists but may belong to another question — still needs acknowledgement. */
export function isExplanationMismatchWarning(code: string) {
  return code.startsWith("explanation_") && code !== "missing_explanation";
}

/** Warnings that need an explicit staff review before an objective item can save. */
export function isReviewConfirmationWarning(code: string, severity: string) {
  return code === "theory_prompt_in_option" || (severity === "warning" && isExplanationMismatchWarning(code));
}

/** Blank / missing explanation must not block confirmation, save or publication. */
export function isAbsentExplanationWarning(code: string) {
  return code === "missing_explanation";
}

/** Matches public.import_confirmation_text: case and whitespace only. Signs such as + and − stay. */
export function confirmationText(value: string) {
  return value.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Figure markers are attached after extraction and are not wording changes. */
export function confirmationTextWithoutAssetMarkers(value: string) {
  return confirmationText(value.replace(/(^|\n)[ \t]*!\[[^\]]*\]\(eps-asset:[^)]+\)[ \t]*/g, "$1"));
}

const FIGURE_MARKER_LINE = /^!\[[^\]]*\]\(eps-asset:[^)]+\)$/;

/** Storage object name for one recovered figure. A key that already ends in the mime extension is not doubled. */
export function importAssetObjectPath(batchId: string, itemId: string, assetId: string, mime: string) {
  const ext =
    mime === "image/png"
      ? "png"
      : mime === "image/jpeg"
        ? "jpg"
        : mime === "image/gif"
          ? "gif"
          : mime === "image/bmp"
            ? "bmp"
            : mime === "image/svg+xml"
              ? "svg"
              : mime === "image/webp"
                ? "webp"
                : "bin";
  const safeId = assetId.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120);
  const suffix = `.${ext}`;
  const base = safeId.toLowerCase().endsWith(suffix) ? safeId.slice(0, -suffix.length) : safeId;
  return `${batchId}/assets/${itemId}/${base}${suffix}`;
}

function stripAssetMarker(text: string, storagePath: string) {
  return text
    .split(/\n+/)
    .filter((line) => {
      const trimmed = line.trim();
      return !(FIGURE_MARKER_LINE.test(trimmed) && trimmed.includes(`eps-asset:${storagePath}`));
    })
    .join("\n\n")
    .trim();
}

/** Structural resolutions are stored by the figure recovery workflow, not acknowledged by a save. */
export function objectiveSaveAcknowledgements(codes: string[]): string[] {
  return [...new Set(codes.map((code) => code.trim()))].filter(
    (code) => code && code !== "unsupported_content" && !code.includes(":"),
  );
}

/** Move one figure between the question and the explanation without changing its file or the answer. */
export function relocateImportAsset(
  working: ImportWorking,
  assetId: string,
  role: ImportWorkingAsset["role"],
): ImportWorking {
  const current = (working.assets ?? []).find((asset) => asset.id === assetId);
  if (!current || current.role === role) return working;
  const assets = (working.assets ?? []).map((asset) => (asset.id === assetId ? { ...asset, role } : asset));
  const moved = assets.find((asset) => asset.id === assetId)!;
  let questionText = current.storagePath ? stripAssetMarker(working.questionText, current.storagePath) : working.questionText;
  let explanation = current.storagePath ? stripAssetMarker(working.explanation ?? "", current.storagePath) : (working.explanation ?? "");
  const marker = moved.storagePath ? `![${moved.alt || "Figure"}](eps-asset:${moved.storagePath})` : "";
  if (marker) {
    if (role === "explanation") explanation = [explanation, marker].filter(Boolean).join("\n\n");
    else questionText = [questionText, marker].filter(Boolean).join("\n\n");
  }
  return { ...working, assets, questionText, explanation: explanation || null };
}

/** Label currently written on a statement line inside the working question. */
export function statementLabelInQuestion(questionText: string, statementText: string, fallback: string) {
  const needle = statementText.trim().slice(0, 48);
  if (!needle) return fallback;
  const line = questionText.split("\n").find((entry) => entry.includes(needle));
  const match = line?.trimStart().match(/^([A-Za-z0-9]+)\.\s/);
  return match?.[1] ?? fallback;
}

/** Replace one irregular statement label in the working question. Other lines stay as they are. */
export function replaceStatementLabel(questionText: string, statementText: string, fromLabel: string, toLabel: string) {
  const needle = statementText.trim().slice(0, 48);
  const nextLabel = toLabel.replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  if (!needle || !fromLabel || !nextLabel || fromLabel === nextLabel) return questionText;
  let changed = false;
  const prefix = `${fromLabel}.`;
  const lines = questionText.split("\n").map((line) => {
    if (changed || !line.includes(needle)) return line;
    const trimmed = line.trimStart();
    if (!trimmed.startsWith(prefix)) return line;
    const start = line.indexOf(prefix);
    changed = true;
    return `${line.slice(0, start)}${nextLabel}.${line.slice(start + prefix.length)}`;
  });
  return changed ? lines.join("\n") : questionText;
}

/** Question text, options or the selected label changed. Explanation-only edits do not. */
export function answerContentChanged(before: ImportWorking, after: ImportWorking) {
  const beforeOptions = [...before.options].sort((a, b) => a.label.localeCompare(b.label));
  const afterOptions = [...after.options].sort((a, b) => a.label.localeCompare(b.label));
  const optionsDiffer =
    beforeOptions.length !== afterOptions.length ||
    beforeOptions.some((option, index) =>
      option.label.toUpperCase() !== afterOptions[index]?.label.toUpperCase() ||
      confirmationText(option.text) !== confirmationText(afterOptions[index]?.text ?? ""),
    );
  return (
    confirmationText(before.questionText) !== confirmationText(after.questionText) ||
    optionsDiffer ||
    (before.correctOptionLabel ?? "").trim().toUpperCase() !== (after.correctOptionLabel ?? "").trim().toUpperCase()
  );
}

export function importListStatus(
  stored: ImportBatchStatus,
  progress: { total: number; saved: number; skipped: number; ready: number; needs: number },
): ImportBatchStatus {
  if (stored === "failed" || stored === "abandoned" || stored === "uploaded") return stored;
  if (progress.total > 0 && progress.needs + progress.ready > 0) return "in_review";
  if (progress.total > 0 && progress.saved + progress.skipped === progress.total) return "completed";
  return stored;
}

/**
 * Shared Import Centre lifecycle. Badges, filters, totals and primary actions must
 * all derive from this definition — never from stored batch.status alone.
 *
 * - in_review: unfinished review work remains
 * - saved_unlinked: drafts saved but no destination paper
 * - saved_linked: saved questions attached to the intended draft paper
 * - published: destination paper is published (a newer unfinished import may coexist)
 * - failed / archived: terminal list states
 * - answers_only / awaiting_extraction / no_questions / extraction_failed: empty-progress labels
 */
export type ImportWorkspaceLifecycle =
  | "in_review"
  | "saved_unlinked"
  | "saved_linked"
  | "published"
  | "failed"
  | "archived"
  | "answers_only"
  | "awaiting_extraction"
  | "no_questions"
  | "extraction_failed";

export type ImportLifecycleInput = {
  archived?: boolean;
  storedStatus: ImportBatchStatus | string;
  documentRole?: "questions" | "answers" | "mixed" | string | null;
  answerEntryCount?: number | null;
  progress: { total: number; saved: number; skipped: number; ready: number; needs: number };
  /**
   * True only when every saved question (including reused bank items) is attached
   * to its intended batch/section paper. Partial attachment is false.
   */
  questionsAttachedToPaper?: boolean;
  hasPaperLink?: boolean;
  paperStatus?: string | null;
  /** True when any linked destination paper is already published. */
  hasPublishedPaper?: boolean;
  rejectionCode?: string | null;
  extractedAt?: string | null;
};

/** Every saved item must sit on its intended paper (section first, else batch). */
export function importSavedQuestionsFullyAttached(input: {
  batchPaperId: string | null;
  items: ReadonlyArray<{
    reviewState: string;
    savedQuestionId: string | null;
    linkedQuestionId?: string | null;
    sectionId: string | null;
  }>;
  sectionPapers: ReadonlyMap<string, string | null>;
  membersByPaper: ReadonlyMap<string, ReadonlySet<string>>;
}): boolean {
  const saved = input.items.filter((item) => item.reviewState === "saved");
  if (!saved.length) return false;
  return saved.every((item) => {
    const questionId = item.savedQuestionId ?? item.linkedQuestionId ?? null;
    if (!questionId) return false;
    const paperId =
      (item.sectionId ? input.sectionPapers.get(item.sectionId) ?? null : null) ?? input.batchPaperId;
    if (!paperId) return false;
    return input.membersByPaper.get(paperId)?.has(questionId) === true;
  });
}

export type ImportLifecycleAction =
  | "resume"
  | "link_paper"
  | "open_paper"
  | "view_paper"
  | "open_import"
  | "recover";

export function importWorkspaceLifecycle(input: ImportLifecycleInput): ImportWorkspaceLifecycle {
  if (input.archived || input.storedStatus === "abandoned") return "archived";
  if (input.storedStatus === "failed") {
    if (input.progress.total === 0 && input.extractedAt) return "extraction_failed";
    return "failed";
  }
  if (input.documentRole === "answers") return "answers_only";
  if (input.storedStatus === "uploaded" && input.progress.total === 0 && !input.extractedAt) {
    return "awaiting_extraction";
  }
  if (input.progress.total === 0) {
    if (input.storedStatus === "failed") return "extraction_failed";
    return "no_questions";
  }
  if (input.progress.needs + input.progress.ready > 0) return "in_review";
  const allSaved =
    input.progress.saved + input.progress.skipped === input.progress.total && input.progress.saved > 0;
  if (!allSaved) return "in_review";
  if (
    (input.paperStatus === "published" || input.hasPublishedPaper) &&
    input.questionsAttachedToPaper
  ) {
    return "published";
  }
  if (input.hasPaperLink && input.questionsAttachedToPaper) return "saved_linked";
  if (input.hasPaperLink && !input.questionsAttachedToPaper) return "saved_unlinked";
  return "saved_unlinked";
}

/** Filter bucket used by the history status control (and SQL p_status). */
export function importLifecycleFilterBucket(
  lifecycle: ImportWorkspaceLifecycle,
): "in_review" | "completed" | "other" {
  if (lifecycle === "in_review" || lifecycle === "awaiting_extraction") return "in_review";
  if (
    lifecycle === "saved_unlinked" ||
    lifecycle === "saved_linked" ||
    lifecycle === "published" ||
    lifecycle === "answers_only"
  ) {
    return "completed";
  }
  return "other";
}

export function importLifecyclePrimaryAction(lifecycle: ImportWorkspaceLifecycle): ImportLifecycleAction {
  switch (lifecycle) {
    case "in_review":
    case "awaiting_extraction":
      return "resume";
    case "saved_unlinked":
      return "link_paper";
    case "saved_linked":
      return "open_paper";
    case "published":
      return "view_paper";
    case "failed":
    case "extraction_failed":
      return "recover";
    default:
      return "open_import";
  }
}

export type ImportListBadge =
  | "in_review"
  | "drafts_saved"
  | "saved_linked"
  | "published"
  | "failed"
  | "removed"
  | "answers_only"
  | "awaiting_extraction"
  | "no_questions";
export type ImportDocumentKind = "objective" | "theory" | "mixed";

/** Short list badge. “Drafts saved” means bank drafts exist — not published to students. */
export function importListBadge(status: ImportBatchStatus): ImportListBadge {
  if (status === "abandoned") return "removed";
  if (status === "failed") return "failed";
  if (status === "completed") return "drafts_saved";
  return "in_review";
}

export function importLifecycleBadge(lifecycle: ImportWorkspaceLifecycle): ImportListBadge {
  switch (lifecycle) {
    case "archived":
      return "removed";
    case "failed":
    case "extraction_failed":
      return "failed";
    case "published":
      return "published";
    case "saved_linked":
      return "saved_linked";
    case "saved_unlinked":
      return "drafts_saved";
    case "answers_only":
      return "answers_only";
    case "awaiting_extraction":
      return "awaiting_extraction";
    case "no_questions":
      return "no_questions";
    default:
      return "in_review";
  }
}

/** Empty-progress copy for answer sheets and failed/empty extracts. */
export function importEmptyProgressKind(
  input: ImportLifecycleInput,
): "answers_only" | "awaiting_extraction" | "no_questions" | "extraction_failed" | null {
  const lifecycle = importWorkspaceLifecycle(input);
  if (
    lifecycle === "answers_only" ||
    lifecycle === "awaiting_extraction" ||
    lifecycle === "no_questions" ||
    lifecycle === "extraction_failed"
  ) {
    return lifecycle;
  }
  return null;
}

/** Objective, theory, or both. A linked paper type is only a fallback when no items were staged. */
export function importDocumentKind(
  kinds: ReadonlyArray<string | null | undefined>,
  paperType: string | null,
): ImportDocumentKind | null {
  const present = new Set(kinds.filter((kind) => kind === "objective" || kind === "theory"));
  if (present.has("objective") && present.has("theory")) return "mixed";
  if (present.has("theory")) return "theory";
  if (present.has("objective")) return "objective";
  if (paperType === "objective" || paperType === "theory" || paperType === "mixed") return paperType;
  return null;
}

export type ImportPaperTypeConflict = "none" | "objective_vs_mixed" | "theory_vs_mixed" | "objective_vs_theory";

/** Staff must correct the linked paper or split the upload before save when kinds disagree. */
export function importPaperTypeConflict(
  documentKind: ImportDocumentKind | null,
  paperType: string | null,
): ImportPaperTypeConflict {
  if (!documentKind || !paperType) return "none";
  const paper = paperType === "practical" ? null : paperType;
  if (!paper || paper === documentKind) return "none";
  if (documentKind === "mixed" && paper !== "mixed") return paper === "objective" ? "objective_vs_mixed" : "theory_vs_mixed";
  if (paper === "mixed" && documentKind !== "mixed") return documentKind === "objective" ? "objective_vs_mixed" : "theory_vs_mixed";
  if (documentKind === "objective" && paper === "theory") return "objective_vs_theory";
  if (documentKind === "theory" && paper === "objective") return "objective_vs_theory";
  return "none";
}

/**
 * Mixed uploads may link an Objective paper to the objective section and a Theory paper to the
 * theory section. When every present section kind has a compatible linked paper, the batch-level
 * Mixed vs Objective/Theory warning must not block saving.
 */
export function importSectionPaperCompatible(sectionKind: "objective" | "theory", paperType: string | null): boolean {
  if (!paperType || paperType === "practical") return false;
  return paperType === sectionKind || paperType === "mixed";
}

export function importMixedSectionsResolved(
  sections: ReadonlyArray<{ kind: string; paperType: string | null }>,
  documentKind: ImportDocumentKind | null,
): boolean {
  if (documentKind !== "mixed") return false;
  const kinds = new Set(sections.map((section) => section.kind).filter((kind) => kind === "objective" || kind === "theory"));
  if (!kinds.has("objective") || !kinds.has("theory")) return false;
  for (const kind of kinds) {
    const matches = sections.filter((section) => section.kind === kind);
    if (!matches.some((section) => importSectionPaperCompatible(kind, section.paperType))) return false;
  }
  return true;
}

/** Prefer section-linked papers for Mixed documents; otherwise use the batch paper conflict. */
export function importResolvedPaperTypeConflict(input: {
  documentKind: ImportDocumentKind | null;
  batchPaperType: string | null;
  sections: ReadonlyArray<{ kind: string; paperType: string | null }>;
}): ImportPaperTypeConflict {
  if (importMixedSectionsResolved(input.sections, input.documentKind)) return "none";
  return importPaperTypeConflict(input.documentKind, input.batchPaperType);
}

export type ImportListProgress = "needs" | "ready" | "drafts" | "skipped" | "none";

/** One progress phrase for the list. Review work comes before draft counts. */
export function importListProgress(progress: { total: number; saved: number; skipped: number; ready: number; needs: number }): ImportListProgress {
  if (progress.total === 0) return "none";
  if (progress.needs > 0) return "needs";
  if (progress.ready > 0) return "ready";
  if (progress.saved > 0) return "drafts";
  if (progress.skipped > 0) return "skipped";
  return "none";
}

export type ImportJourneyStep = 1 | 2 | 3 | 4 | 5;
export type ImportJourneyBlock = "paper" | "review" | "save" | "theoryPublish" | "publish";

/** Which guided step is current, and what still blocks the admin. */
export function importJourney(input: {
  paperLinked: boolean;
  total: number;
  needs: number;
  ready: number;
  saved: number;
  theoryOnly: boolean;
}): { step: ImportJourneyStep; block: ImportJourneyBlock | null } {
  if (!input.paperLinked) return { step: 1, block: "paper" };
  if (input.needs > 0) return { step: 3, block: "review" };
  if (input.ready > 0) return { step: 4, block: "save" };
  if (input.total > 0 && input.saved === input.total && input.theoryOnly) return { step: 5, block: "theoryPublish" };
  if (input.total > 0 && input.saved === input.total) return { step: 5, block: "publish" };
  if (input.total === 0) return { step: 2, block: null };
  return { step: 3, block: "review" };
}

/** Every item lands in exactly one of the four categories. */
export function batchProgress(items: ImportStatusInput[]) {
  const counts: Record<ImportUiStatus, number> = { needs_review: 0, ready: 0, saved: 0, skipped: 0 };
  for (const item of items) counts[importUiStatus(item)] += 1;
  return { total: items.length, needs: counts.needs_review, ready: counts.ready, saved: counts.saved, skipped: counts.skipped };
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
