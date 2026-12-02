import {
  answerKeyMatchKey,
  type AnswerKeyConflict,
  type AnswerKeyEntry,
  type AnswerKeyParseResult,
} from "./answer-key.ts";

export type AnswerMatchTarget = {
  itemId: string;
  sourceNumber: number | null;
  exam?: string | null;
  year?: number | null;
  session?: string | null;
  paper?: string | null;
  optionLabels: string[];
  existingAnswer: string | null;
};

export type AnswerMatchHit = {
  itemId: string;
  status: "matched" | "conflict" | "ambiguous" | "label_missing" | "unmatched";
  answerLabel: string | null;
  explanation: string | null;
  key: string;
  sources: AnswerKeyEntry[];
  notes: string[];
};

export type AnswerMatchSummary = {
  matched: AnswerMatchHit[];
  conflicts: AnswerMatchHit[];
  ambiguous: AnswerMatchHit[];
  unmatchedQuestions: AnswerMatchTarget[];
  unmatchedAnswers: AnswerKeyEntry[];
  answerConflicts: AnswerKeyConflict[];
  duplicateAnswers: AnswerKeyEntry[];
};

/**
 * Match answer-key entries onto import items strictly by source question number
 * (and exam/year/session/paper when available). Never shifts answers across gaps
 * and never invents an answer when identifiers are missing or labels conflict.
 */
export function matchAnswerKeyToQuestions(
  parsed: AnswerKeyParseResult,
  targets: readonly AnswerMatchTarget[],
): AnswerMatchSummary {
  const unmatchedSet = new Set(parsed.unmatched);
  const conflictKeys = new Set(parsed.conflicts.map((item) => item.key));
  const usable = new Map<string, AnswerKeyEntry[]>();
  for (const entry of parsed.entries) {
    if (unmatchedSet.has(entry) || !entry.answerLabel || entry.questionNumber == null) continue;
    const key = answerKeyMatchKey(entry);
    if (conflictKeys.has(key)) continue;
    const list = usable.get(key) ?? [];
    list.push(entry);
    usable.set(key, list);
  }

  const matched: AnswerMatchHit[] = [];
  const conflicts: AnswerMatchHit[] = [];
  const ambiguous: AnswerMatchHit[] = [];
  const unmatchedQuestions: AnswerMatchTarget[] = [];
  const usedKeys = new Set<string>();

  for (const target of targets) {
    if (target.sourceNumber == null) {
      unmatchedQuestions.push(target);
      continue;
    }
    const key = answerKeyMatchKey({
      exam: target.exam,
      year: target.year,
      session: target.session,
      paper: target.paper,
      questionNumber: target.sourceNumber,
    });
    const conflict =
      parsed.conflicts.find((item) => item.key === key) ??
      parsed.conflicts.find((item) => {
        const sample = item.entries[0];
        if (!sample || sample.questionNumber !== target.sourceNumber) return false;
        if (target.year != null && sample.year != null && sample.year !== target.year) return false;
        if (
          target.exam &&
          target.exam.toUpperCase() !== "UNKNOWN" &&
          sample.exam !== "unknown" &&
          sample.exam.toUpperCase() !== target.exam.toUpperCase()
        ) {
          return false;
        }
        return true;
      });
    if (conflict) {
      conflicts.push({
        itemId: target.itemId,
        status: "conflict",
        answerLabel: null,
        explanation: null,
        key: conflict.key,
        sources: conflict.entries,
        notes: [`Conflicting answers ${conflict.labels.join(" / ")} — review required.`],
      });
      usedKeys.add(conflict.key);
      continue;
    }

    const exact = (usable.get(key) ?? []).filter((entry) => {
      if (!target.exam || target.exam.toUpperCase() === "UNKNOWN" || entry.exam === "unknown") return true;
      return entry.exam.toUpperCase() === target.exam.toUpperCase();
    });

    // Fall back to source-number matching constrained by year (and exam when both are known).
    // Never shifts to a different question number across a source gap.
    const relaxed =
      exact.length > 0
        ? exact
        : [...usable.values()]
            .flat()
            .filter((entry) => {
              if (entry.questionNumber !== target.sourceNumber) return false;
              if (target.year != null && entry.year != null && entry.year !== target.year) return false;
              if (
                target.exam &&
                target.exam.toUpperCase() !== "UNKNOWN" &&
                entry.exam !== "unknown" &&
                entry.exam.toUpperCase() !== target.exam.toUpperCase()
              ) {
                return false;
              }
              return true;
            });

    if (relaxed.length === 0) {
      unmatchedQuestions.push(target);
      continue;
    }

    const sourceKeys = [...new Set(relaxed.map((entry) => answerKeyMatchKey(entry)))];
    const labels = [...new Set(relaxed.map((entry) => entry.answerLabel).filter(Boolean) as string[])];
    if (labels.length > 1) {
      ambiguous.push({
        itemId: target.itemId,
        status: "ambiguous",
        answerLabel: null,
        explanation: null,
        key,
        sources: relaxed,
        notes: ["Multiple answer letters match this question identity."],
      });
      sourceKeys.forEach((sourceKey) => usedKeys.add(sourceKey));
      continue;
    }

    const label = labels[0] ?? null;
    if (!label || (target.optionLabels.length > 0 && !target.optionLabels.map((item) => item.toUpperCase()).includes(label))) {
      ambiguous.push({
        itemId: target.itemId,
        status: "label_missing",
        answerLabel: label,
        explanation: relaxed[0]?.explanation ?? null,
        key,
        sources: relaxed,
        notes: ["Answer letter is not present among the extracted options."],
      });
      sourceKeys.forEach((sourceKey) => usedKeys.add(sourceKey));
      continue;
    }

    matched.push({
      itemId: target.itemId,
      status: "matched",
      answerLabel: label,
      explanation: relaxed[0]?.explanation || null,
      key: sourceKeys[0] ?? key,
      sources: relaxed,
      notes: target.existingAnswer && target.existingAnswer.toUpperCase() !== label
        ? [`Replaces previous candidate ${target.existingAnswer}.`]
        : [],
    });
    sourceKeys.forEach((sourceKey) => usedKeys.add(sourceKey));
  }

  const unusedAnswers = parsed.entries.filter((entry) => {
    if (unmatchedSet.has(entry) || !entry.answerLabel || entry.questionNumber == null) return false;
    const key = answerKeyMatchKey(entry);
    return !usedKeys.has(key) && !conflictKeys.has(key);
  });

  return {
    matched,
    conflicts,
    ambiguous,
    unmatchedQuestions,
    unmatchedAnswers: [...parsed.unmatched, ...unusedAnswers],
    answerConflicts: parsed.conflicts,
    duplicateAnswers: parsed.duplicates,
  };
}
