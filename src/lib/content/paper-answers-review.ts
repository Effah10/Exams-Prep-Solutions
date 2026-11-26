import {
  detectCreditCapFromStem,
  validateMarkingPoints,
  type MarksValidation,
} from "./marking-scheme.ts";

export type MarksSource = "printed" | "extracted" | "ai" | "manual";
export type AnswerSource = "staff" | "imported" | "ai" | "none";
export type SuggestionApproval = "unapproved" | "approved" | null;

export type PaperAnswerReviewPoint = {
  text: string;
  marks: number;
  /** When true, this row is an acceptable alternative beyond the credit cap (listed but not all earnable). */
  alternative?: boolean;
};

export type PaperAnswerReviewRow = {
  questionId: string;
  sourceNumber: number | null;
  displayOrder: number;
  paperPosition: number;
  promptSnippet: string;
  questionText: string;
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  paperMarks: number | null;
  printedMarks: number | null;
  marksSource: MarksSource;
  answerSource: AnswerSource;
  suggestionApproval: SuggestionApproval;
  hasImportedSuggestion: boolean;
  importedSuggestion: string;
  hasStaffModelAnswer: boolean;
  hasStaffPoints: boolean;
  /** Student-facing maximum for this question from the paper scheme / printed marks. */
  studentMaximum: number | null;
  /** Max earnable when stem says “state any N” even if the guide lists more answers. */
  creditCap: number | null;
  marksValidation: MarksValidation | null;
  /** Required diagram/table appears unreadable — do not invent content. */
  diagramFlag: "ok" | "unreadable" | null;
  updatedAt: string;
};

const PRINTED_MARKS = /\b(\d{1,3}(?:\.\d{1,2})?)\s*marks?\b/i;

/** Prefer an explicit printed marks figure in the stem; otherwise null. */
export function extractPrintedMarks(text: string): number | null {
  const match = PRINTED_MARKS.exec(text);
  if (!match) return null;
  const value = Number(match[1]);
  return Number.isFinite(value) && value > 0 ? value : null;
}

/** A blank row with a default 1 must not count as a suggestion. */
export function isBlankDefaultPoint(point: PaperAnswerReviewPoint): boolean {
  return !point.text.trim();
}

export function meaningfulPoints(points: readonly PaperAnswerReviewPoint[]): PaperAnswerReviewPoint[] {
  return points
    .map((point) => ({ text: point.text.trim(), marks: Number(point.marks) || 0 }))
    .filter((point) => point.text.length > 0 && point.marks > 0);
}

export function resolveMarksSource(input: {
  paperMarks: number | null;
  printedMarks: number | null;
  points: PaperAnswerReviewPoint[];
  staffEditedPoints: boolean;
}): MarksSource {
  const points = meaningfulPoints(input.points);
  if (input.staffEditedPoints) return "manual";
  if (input.printedMarks != null) return "printed";
  if (input.paperMarks != null) return "extracted";
  if (points.length) return "ai";
  return "manual";
}

/**
 * @deprecated Prefer validateMarkingPoints — silent rescale is not allowed.
 * Kept for callers that only need a draft suggestion before staff edit.
 */
export function capPointsToMaximum(points: PaperAnswerReviewPoint[], maximum: number | null): PaperAnswerReviewPoint[] {
  if (maximum == null || maximum <= 0 || !points.length) return points;
  const total = points.reduce((sum, point) => sum + point.marks, 0);
  if (total <= maximum) return points;
  // Do not rescale — return points unchanged; callers must flag mismatch.
  return points;
}

/** Flag when point totals disagree with the scheme maximum (no silent rescale). */
export function validatePointsAgainstScheme(
  points: PaperAnswerReviewPoint[],
  maximum: number | null,
  creditCap: number | null = null,
): MarksValidation {
  return validateMarkingPoints({ points, maximum, creditCap });
}

/** Detect unreadable required figures in question markdown. */
export function detectDiagramFlag(questionText: string): "ok" | "unreadable" | null {
  const figures = [...questionText.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
  if (!figures.length) return null;
  for (const match of figures) {
    const alt = (match[1] ?? "").toLowerCase();
    const src = (match[2] ?? "").trim();
    if (/unreadable|missing|corrupt|placeholder|recovered figure/i.test(alt)) return "unreadable";
    if (!src || src === "#" || /missing|broken/i.test(src)) return "unreadable";
  }
  return "ok";
}

/**
 * Draft answer + points for an incomplete question.
 * Reuses imported text first; otherwise builds a structured draft from parts in the stem.
 * Never invents diagram content when the figure is flagged unreadable.
 */
export function draftAnswerAndMarks(input: {
  questionText: string;
  importedSuggestion: string;
  existingAnswer: string;
  existingPoints: PaperAnswerReviewPoint[];
  maximum: number | null;
}): {
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  answerSource: AnswerSource;
  diagramFlag: "ok" | "unreadable" | null;
  creditCap: number | null;
} {
  const diagramFlag = detectDiagramFlag(input.questionText);
  const maximum = input.maximum;
  const creditCap = detectCreditCapFromStem(input.questionText, 1, maximum);

  if (diagramFlag === "unreadable" && !input.existingAnswer.trim() && !input.importedSuggestion.trim()) {
    return {
      modelAnswer: "",
      points: [],
      answerSource: "none",
      diagramFlag,
      creditCap,
    };
  }

  if (input.existingAnswer.trim() && meaningfulPoints(input.existingPoints).length) {
    return {
      modelAnswer: input.existingAnswer,
      points: meaningfulPoints(input.existingPoints),
      answerSource: "staff",
      diagramFlag,
      creditCap,
    };
  }

  if (input.importedSuggestion.trim()) {
    const answer = input.existingAnswer.trim() || input.importedSuggestion.trim();
    const points = meaningfulPoints(input.existingPoints).length
      ? meaningfulPoints(input.existingPoints)
      : suggestMarkingPointsFromAnswer(answer, creditCap ?? maximum);
    return { modelAnswer: answer, points, answerSource: input.existingAnswer.trim() ? "staff" : "imported", diagramFlag, creditCap };
  }

  // Structured draft from stem parts — labelled AI/manual draft, not an official scheme.
  const parts = input.questionText
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, "").trim())
    .filter((line) => /^\(?[ivx0-9]+[).]/i.test(line) || /\([a-z]\)/i.test(line));

  if (parts.length) {
    const each =
      creditCap != null && creditCap > 0
        ? Math.max(0.25, Math.round((creditCap / parts.length) * 100) / 100)
        : maximum != null && maximum > 0
          ? Math.max(0.25, Math.round((maximum / parts.length) * 100) / 100)
          : 1;
    const points = parts.map((text) => ({ text: text.replace(/^\(?[ivx0-9a-z]+[).]\s*/i, "").trim() || text, marks: each }));
    const modelAnswer = points.map((point, index) => `(${index + 1}) ${point.text}`).join("\n");
    return { modelAnswer, points, answerSource: "ai", diagramFlag, creditCap };
  }

  const stem = input.questionText.replace(/\s+/g, " ").trim().slice(0, 280);
  const modelAnswer = stem ? `Draft answer based on the question: ${stem}` : "";
  const points = modelAnswer
    ? suggestMarkingPointsFromAnswer(modelAnswer, creditCap ?? maximum)
    : [];
  return { modelAnswer, points, answerSource: modelAnswer ? "ai" : "none", diagramFlag, creditCap };
}

/** Turn imported suggestion JSON blocks into plain model-answer text. */
export function suggestionBlocksToText(content: unknown): string {
  if (!content || typeof content !== "object") return "";
  const blocks = (content as { blocks?: unknown }).blocks;
  if (!Array.isArray(blocks)) return "";
  return blocks
    .map((block) => (block && typeof block === "object" && "text" in block ? String((block as { text?: unknown }).text ?? "") : ""))
    .map((text) => text.trim())
    .filter(Boolean)
    .join("\n");
}

/** Propose marking points from an existing answer when none were supplied. */
export function suggestMarkingPointsFromAnswer(answer: string, maximum: number | null): PaperAnswerReviewPoint[] {
  const trimmed = answer.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return [];
  const lines = trimmed
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
    .filter(Boolean);
  const parts =
    lines.length > 1
      ? lines
      : trimmed
          .split(/(?<=[.!?])\s+(?=[A-Z(])/)
          .map((part) => part.trim())
          .filter((part) => part.length > 8);
  const chunks = parts.length ? parts : [trimmed];
  const each =
    maximum != null && maximum > 0 ? Math.max(0.25, Math.round((maximum / chunks.length) * 100) / 100) : 1;
  return capPointsToMaximum(
    chunks.map((text) => ({ text, marks: each })),
    maximum,
  );
}

export function totalMarks(points: readonly PaperAnswerReviewPoint[]): number {
  return meaningfulPoints(points).reduce((sum, point) => sum + point.marks, 0);
}
