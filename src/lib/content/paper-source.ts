/** Provenance of an examination paper (exam_papers.source_classification). */
export const PAPER_SOURCE_CLASSIFICATIONS = [
  "official_past_paper",
  "practice_adaptation",
  "independent_practice",
] as const;

export type PaperSourceClassification = (typeof PAPER_SOURCE_CLASSIFICATIONS)[number];

export function parsePaperSourceClassification(value: unknown): PaperSourceClassification | null {
  return PAPER_SOURCE_CLASSIFICATIONS.find((item) => item === value) ?? null;
}

/** Practice adaptations and independent practice sets are never official papers or rankings material. */
export function isPracticeMaterial(value: PaperSourceClassification | null | undefined): boolean {
  return value === "practice_adaptation" || value === "independent_practice";
}
