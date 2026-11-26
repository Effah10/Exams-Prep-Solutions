export type MarksSource = "printed" | "extracted" | "ai" | "manual";
export type AnswerSource = "staff" | "imported" | "none";
export type SuggestionApproval = "unapproved" | "approved" | null;

export type PaperAnswerReviewPoint = {
  text: string;
  marks: number;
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

/** Cap proposed point totals to the question maximum (do not sum every alternative). */
export function capPointsToMaximum(points: PaperAnswerReviewPoint[], maximum: number | null): PaperAnswerReviewPoint[] {
  if (maximum == null || maximum <= 0 || !points.length) return points;
  const total = points.reduce((sum, point) => sum + point.marks, 0);
  if (total <= maximum) return points;
  const scale = maximum / total;
  const scaled = points.map((point) => ({
    ...point,
    marks: Math.round(point.marks * scale * 100) / 100,
  }));
  const used = scaled.slice(0, -1).reduce((sum, point) => sum + point.marks, 0);
  scaled[scaled.length - 1] = {
    ...scaled[scaled.length - 1]!,
    marks: Math.round((maximum - used) * 100) / 100,
  };
  return scaled;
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
