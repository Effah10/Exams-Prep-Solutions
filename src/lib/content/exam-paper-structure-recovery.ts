import type { PaperExtractionResult } from "../import/docx/paper.ts";

export type ExistingPaperQuestionForRecovery = {
  questionId: string;
  questionType: "objective" | "theory";
  sourceNumber: number | null;
  displayOrder: number;
  questionText: string;
};

export type StructureRecoveryStatus = "ready" | "unchanged" | "staff_edited" | "uncertain";

export type StructureRecoveryItem = {
  questionId: string;
  questionType: "objective" | "theory";
  sourceNumber: number | null;
  displayOrder: number;
  status: StructureRecoveryStatus;
  reason: string | null;
  currentText: string;
  proposedText: string | null;
};

export type StructureRecoveryPreview = {
  ready: StructureRecoveryItem[];
  unchanged: StructureRecoveryItem[];
  staffEdited: StructureRecoveryItem[];
  uncertain: StructureRecoveryItem[];
};

function normaliseCompare(text: string): string {
  return text
    .replace(/\*\*|\+\+|\*/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function lastBlock(text: string): string {
  const blocks = text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((b) => b.trim())
    .filter(Boolean);
  return blocks.at(-1) ?? text.trim();
}

/**
 * Matches extracted DOCX headings, section directions, passages, and paragraph breaks
 * onto an existing saved exam paper's questions without duplicating items or overwriting staff edits.
 */
export function buildPaperStructureRecoveryPreview(
  extracted: PaperExtractionResult,
  existingQuestions: readonly ExistingPaperQuestionForRecovery[],
): StructureRecoveryPreview {
  const objectiveCandidates = extracted.sections
    .filter((s) => s.kind === "objective")
    .flatMap((s) =>
      s.extraction.questions.map((q) => ({
        sourceNumber: q.sourceNumber ?? q.sequence,
        fullText: q.questionText.trim(),
        baseStem: lastBlock(q.questionText),
      })),
    );

  const theoryCandidates = extracted.sections
    .filter((s) => s.kind === "theory")
    .flatMap((s) =>
      s.extraction.questions.map((q) => ({
        sourceNumber: q.sourceNumber ?? q.sequence,
        fullText: q.prompt.trim(),
        baseStem: q.prompt.trim(),
      })),
    );

  const ready: StructureRecoveryItem[] = [];
  const unchanged: StructureRecoveryItem[] = [];
  const staffEdited: StructureRecoveryItem[] = [];
  const uncertain: StructureRecoveryItem[] = [];

  for (const existing of existingQuestions) {
    const pool = existing.questionType === "theory" ? theoryCandidates : objectiveCandidates;
    const keyNumber = existing.sourceNumber ?? existing.displayOrder;
    const matches = pool.filter((candidate) => candidate.sourceNumber === keyNumber);

    if (matches.length !== 1) {
      uncertain.push({
        questionId: existing.questionId,
        questionType: existing.questionType,
        sourceNumber: existing.sourceNumber,
        displayOrder: existing.displayOrder,
        status: "uncertain",
        reason: matches.length === 0 ? "no_source_match" : "ambiguous_match",
        currentText: existing.questionText,
        proposedText: null,
      });
      continue;
    }

    const match = matches[0];
    const currentTrimmed = existing.questionText.trim();
    const proposedTrimmed = match.fullText.trim();

    if (currentTrimmed === proposedTrimmed) {
      unchanged.push({
        questionId: existing.questionId,
        questionType: existing.questionType,
        sourceNumber: existing.sourceNumber,
        displayOrder: existing.displayOrder,
        status: "unchanged",
        reason: null,
        currentText: existing.questionText,
        proposedText: proposedTrimmed,
      });
      continue;
    }

    const currentNorm = normaliseCompare(currentTrimmed);
    const fullNorm = normaliseCompare(proposedTrimmed);
    const baseNorm = normaliseCompare(match.baseStem);

    const safeToUpdate =
      existing.questionType === "theory"
        ? currentNorm === fullNorm
        : currentNorm === fullNorm ||
          currentNorm === baseNorm ||
          (baseNorm.length >= 16 && currentNorm.endsWith(baseNorm) && fullNorm.endsWith(baseNorm));

    if (safeToUpdate) {
      ready.push({
        questionId: existing.questionId,
        questionType: existing.questionType,
        sourceNumber: existing.sourceNumber,
        displayOrder: existing.displayOrder,
        status: "ready",
        reason: null,
        currentText: existing.questionText,
        proposedText: proposedTrimmed,
      });
    } else {
      staffEdited.push({
        questionId: existing.questionId,
        questionType: existing.questionType,
        sourceNumber: existing.sourceNumber,
        displayOrder: existing.displayOrder,
        status: "staff_edited",
        reason: "stem_differs_from_source",
        currentText: existing.questionText,
        proposedText: proposedTrimmed,
      });
    }
  }

  return { ready, unchanged, staffEdited, uncertain };
}
