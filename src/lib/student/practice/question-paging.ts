/** Objective sessions show questions in pairs from this width; narrower screens show one question at a time. */
export const PAIRED_QUESTIONS_QUERY = "(min-width: 1024px)";

/** Show the paper’s original number only when it differs from the session position (1-based). */
export function objectiveOriginalNumber(sourceNumber: number | null | undefined, sessionPosition: number): number | null {
  if (sourceNumber == null || !Number.isFinite(sourceNumber) || sourceNumber === sessionPosition) return null;
  return sourceNumber;
}

/** The pair holding a question. Both are rendered at every width; narrow screens hide the inactive one with CSS. */
export function questionPair(index: number, total: number): number[] {
  const start = index - (index % 2);
  return [start, start + 1].filter((value) => value >= 0 && value < total);
}

/** Previous/Next target: the neighbouring pair when paired, otherwise the neighbouring question. Null at either end. */
export function stepQuestion(index: number, total: number, paired: boolean, direction: 1 | -1): number | null {
  const start = paired ? index - (index % 2) : index;
  const next = start + direction * (paired ? 2 : 1);
  return next >= 0 && next < total ? next : null;
}
