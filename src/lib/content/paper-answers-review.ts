export type MarksSource = "printed" | "extracted" | "ai" | "manual";

export type PaperAnswerReviewPoint = {
  text: string;
  marks: number;
};

export type PaperAnswerReviewRow = {
  questionId: string;
  sourceNumber: number | null;
  promptSnippet: string;
  questionText: string;
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  paperMarks: number | null;
  printedMarks: number | null;
  marksSource: MarksSource;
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

export function resolveMarksSource(input: {
  paperMarks: number | null;
  printedMarks: number | null;
  points: PaperAnswerReviewPoint[];
  staffEditedPoints: boolean;
}): MarksSource {
  if (input.staffEditedPoints) return "manual";
  if (input.printedMarks != null) return "printed";
  if (input.paperMarks != null) return "extracted";
  if (input.points.length) return "ai";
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
