import type { PaperExtractionResult } from "../import/docx/paper.ts";

export type ExistingPaperQuestionForRecovery = {
  questionId: string;
  questionType: "objective" | "theory";
  sourceNumber: number | null;
  displayOrder: number;
  questionText: string;
  /** Only `draft` questions may be updated by recovery. Defaults to `draft` when omitted. */
  status?: string;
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

function prependSectionHeadingIfMissing(heading: string | null | undefined, prompt: string): string {
  const cleanHeading = (heading ?? "").trim();
  const cleanPrompt = prompt.trim();
  if (!cleanHeading) return cleanPrompt;
  const headingNorm = normaliseCompare(cleanHeading);
  const promptNorm = normaliseCompare(cleanPrompt);
  if (!headingNorm || promptNorm.startsWith(headingNorm)) return cleanPrompt;
  return `**${cleanHeading}**\n\n${cleanPrompt}`;
}

/**
 * Matches extracted DOCX headings, section directions, passages, and paragraph breaks
 * onto an existing saved exam paper's questions without duplicating items or overwriting staff edits.
 * Only unedited `draft` questions are placed in `ready`.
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
      s.extraction.questions.map((q, index) => {
        const rawPrompt = q.prompt.trim();
        const fullText = index === 0 ? prependSectionHeadingIfMissing(s.heading?.text, rawPrompt) : rawPrompt;
        return {
          sourceNumber: q.sourceNumber ?? q.sequence,
          fullText,
          baseStem: rawPrompt,
        };
      }),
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

    if (existing.status && existing.status !== "draft") {
      staffEdited.push({
        questionId: existing.questionId,
        questionType: existing.questionType,
        sourceNumber: existing.sourceNumber,
        displayOrder: existing.displayOrder,
        status: "staff_edited",
        reason: "not_draft",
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
        ? currentNorm === fullNorm ||
          currentNorm === baseNorm ||
          (currentNorm.length >= 40 && fullNorm.endsWith(currentNorm))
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

/**
 * Inserts a shared section/passage image marker (`![alt](eps-asset:...)`) into a draft
 * question's text without duplicating it if already present.
 */
export function applySectionImageToQuestionText(
  questionText: string,
  imageMarkdown: string,
  placement: "above" | "below" = "above",
): string {
  const cleanText = questionText.trim();
  const cleanMarker = imageMarkdown.trim();
  if (!cleanMarker) return cleanText;
  const assetMatch = cleanMarker.match(/eps-asset:[^)\s]+/i);
  if (assetMatch && cleanText.includes(assetMatch[0])) {
    return cleanText;
  }
  if (!cleanText) return cleanMarker;
  return placement === "below" ? `${cleanText}\n\n${cleanMarker}` : `${cleanMarker}\n\n${cleanText}`;
}
