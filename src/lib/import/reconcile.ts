/**
 * Compares unsaved import items with the questions already on a paper. Pure.
 * A shared question number is only a hint: the content decides.
 */

export type ReconcileOption = { label: string; text: string };
export type ReconcileContent = {
  kind: "objective" | "theory";
  number: number | null;
  text: string;
  options: ReconcileOption[];
  correct: string | null;
};
export type ReconcileItem = ReconcileContent & { itemId: string };
export type ReconcileQuestion = ReconcileContent & { questionId: string };

/**
 * identical: same content apart from spacing, case, punctuation and super/subscript digits.
 * wording: the same question with small differences, and the same answer.
 * review: similar, but the answer, an amount, a formula or much of the text differs.
 * different: nothing on the paper matches, although its number is already used.
 * missing: nothing on the paper matches and its number is free.
 */
export type ReconcileVerdict = "identical" | "wording" | "review" | "different" | "missing";
export type ReconcileDifference = "text" | "options" | "answer" | "values";
export type ReconcileMatch = {
  itemId: string;
  questionId: string | null;
  verdict: ReconcileVerdict;
  similarity: number;
  differences: ReconcileDifference[];
};

export function comparableText(value: string) {
  return value
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    // Compatibility form turns CO₂ and x² into CO2 and x2.
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐-―−]/g, "-")
    .replace(/(?<=\d)\s*°\s*c\b/g, " degc")
    .replace(/[^\p{L}\p{N}+\-/=.<>%\s]/gu, " ")
    .replace(/[.\-](?=\s|$)|(?<=^|\s)[.](?=\s)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Bigram similarity from 0 to 1. Small spelling fixes stay close to 1. */
export function similarity(left: string, right: string) {
  if (left === right) return 1;
  const pairs = (value: string) => {
    const counts = new Map<string, number>();
    const compact = value.replace(/\s+/g, "");
    for (let index = 0; index < compact.length - 1; index += 1) {
      const pair = compact.slice(index, index + 2);
      counts.set(pair, (counts.get(pair) ?? 0) + 1);
    }
    return counts;
  };
  const a = pairs(left);
  const b = pairs(right);
  const size = [...a.values(), ...b.values()].reduce((sum, count) => sum + count, 0);
  if (!size) return 0;
  let shared = 0;
  for (const [pair, count] of a) shared += Math.min(count, b.get(pair) ?? 0);
  return (2 * shared) / size;
}

/** Numbers and formulas. A change here can change the question, however similar the words are. */
function values(value: string) {
  return (value.match(/-?\d+(?:\.\d+)?|[a-z]*\d+[a-z\d]*/g) ?? []).join(" ");
}

const optionMap = (options: ReconcileOption[]) => new Map(options.map((option) => [option.label.trim().toUpperCase(), comparableText(option.text)]));

export function compareContent(item: ReconcileContent, question: ReconcileContent) {
  const itemText = comparableText(item.text);
  const questionText = comparableText(question.text);
  const itemOptions = optionMap(item.options);
  const questionOptions = optionMap(question.options);
  const labels = [...new Set([...itemOptions.keys(), ...questionOptions.keys()])];
  const textScore = similarity(itemText, questionText);
  const optionScores = labels.map((label) => similarity(itemOptions.get(label) ?? "", questionOptions.get(label) ?? ""));
  const optionScore = optionScores.length ? optionScores.reduce((sum, score) => sum + score, 0) / optionScores.length : 1;
  const differences: ReconcileDifference[] = [];
  if (textScore < 1) differences.push("text");
  if (optionScores.some((score) => score < 1)) differences.push("options");
  if (item.kind === "objective" && item.correct !== question.correct) differences.push("answer");
  if (values(itemText) !== values(questionText) || labels.some((label) => values(itemOptions.get(label) ?? "") !== values(questionOptions.get(label) ?? ""))) {
    differences.push("values");
  }
  const score = labels.length ? textScore * 0.6 + optionScore * 0.4 : textScore;
  let verdict: "identical" | "wording" | "review" | "none";
  if (!differences.length) verdict = "identical";
  else if (textScore < 0.5 || score < 0.6) verdict = "none";
  else if (textScore >= 0.8 && Math.min(1, ...optionScores) >= 0.7 && !differences.includes("answer") && !differences.includes("values")) verdict = "wording";
  else verdict = "review";
  return { verdict, similarity: Math.round(score * 1000) / 1000, differences };
}

/** Each question on the paper is offered to one item only, best match first. */
export function reconcileItems(items: ReconcileItem[], questions: ReconcileQuestion[], usedQuestionIds: string[] = []): ReconcileMatch[] {
  const taken = new Set(usedQuestionIds);
  const rank = { identical: 0, wording: 1, review: 2 } as const;
  const candidates = items.flatMap((item) => questions.flatMap((question) => {
    if (question.kind !== item.kind || taken.has(question.questionId)) return [];
    const result = compareContent(item, question);
    return result.verdict === "none" ? [] : [{ ...result, verdict: result.verdict, itemId: item.itemId, questionId: question.questionId, sameNumber: item.number !== null && item.number === question.number }];
  }));
  candidates.sort((a, b) => rank[a.verdict] - rank[b.verdict] || Number(b.sameNumber) - Number(a.sameNumber) || b.similarity - a.similarity);
  const matched = new Map<string, ReconcileMatch>();
  for (const candidate of candidates) {
    if (matched.has(candidate.itemId) || taken.has(candidate.questionId)) continue;
    taken.add(candidate.questionId);
    matched.set(candidate.itemId, {
      itemId: candidate.itemId,
      questionId: candidate.questionId,
      // Matching a differently numbered question is never automatic.
      verdict: candidate.sameNumber ? candidate.verdict : "review",
      similarity: candidate.similarity,
      differences: candidate.differences,
    });
  }
  const numbers = new Set(questions.map((question) => question.number).filter((number) => number !== null));
  return items.map((item) => matched.get(item.itemId) ?? {
    itemId: item.itemId,
    questionId: null,
    verdict: item.number !== null && numbers.has(item.number) ? "different" : "missing",
    similarity: 0,
    differences: [],
  });
}

/** Safe to accept together: the existing question stays exactly as it is. */
export const isSafeMatch = (verdict: ReconcileVerdict) => verdict === "identical" || verdict === "wording";

/** Every import is compared on its own: a question matched in one upload can also match in another upload of the same paper. */
export function reconcileImports(
  items: (ReconcileItem & { batchId: string })[],
  questions: ReconcileQuestion[],
  used: { batchId: string; questionId: string }[],
): ReconcileMatch[] {
  return [...new Set(items.map((item) => item.batchId))].flatMap((batchId) => reconcileItems(
    items.filter((item) => item.batchId === batchId),
    questions,
    used.filter((row) => row.batchId === batchId).map((row) => row.questionId),
  ));
}
