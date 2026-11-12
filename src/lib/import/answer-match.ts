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
 * Match answer-key entries onto import items by exam/year/session/paper/question number.
 * Never invents an answer when identifiers are missing or labels conflict.
 */
export function matchAnswerKeyToQuestions(
  parsed: AnswerKeyParseResult,
  targets: readonly AnswerMatchTarget[],
): AnswerMatchSummary {
  const conflictKeys = new Set(parsed.conflicts.map((item) => item.key));
  const usable = new Map<string, AnswerKeyEntry[]>();
  for (const entry of parsed.entries) {
    if (!entry.answerLabel || entry.questionNumber == null || entry.year == null || entry.exam === "unknown") continue;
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
    if (target.sourceNumber == null || target.year == null) {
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
    const conflict = parsed.conflicts.find((item) => item.key === key);
    if (conflict) {
      conflicts.push({
        itemId: target.itemId,
        status: "conflict",
        answerLabel: null,
        explanation: null,
        key,
        sources: conflict.entries,
        notes: [`Conflicting answers ${conflict.labels.join(" / ")} — review required.`],
      });
      usedKeys.add(key);
      continue;
    }

    const candidates = (usable.get(key) ?? []).filter((entry) => {
      if (!target.exam || target.exam.toUpperCase() === "UNKNOWN") return true;
      return entry.exam.toUpperCase() === target.exam.toUpperCase();
    });

    // Soften exam mismatch when the paper year+number is unique in the answer key.
    const relaxed =
      candidates.length > 0
        ? candidates
        : [...usable.entries()]
            .filter(([entryKey]) => entryKey.endsWith(`|${target.sourceNumber}`) && entryKey.includes(`|${target.year}|`))
            .flatMap(([, list]) => list);

    if (relaxed.length === 0) {
      unmatchedQuestions.push(target);
      continue;
    }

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
      usedKeys.add(key);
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
      usedKeys.add(key);
      continue;
    }

    matched.push({
      itemId: target.itemId,
      status: "matched",
      answerLabel: label,
      explanation: relaxed[0]?.explanation || null,
      key,
      sources: relaxed,
      notes: target.existingAnswer && target.existingAnswer.toUpperCase() !== label
        ? [`Replaces previous candidate ${target.existingAnswer}.`]
        : [],
    });
    usedKeys.add(key);
  }

  const unmatchedAnswers = parsed.entries.filter((entry) => {
    if (!entry.answerLabel || entry.questionNumber == null || entry.year == null || entry.exam === "unknown") {
      return parsed.unmatched.includes(entry);
    }
    const key = answerKeyMatchKey(entry);
    return !usedKeys.has(key) && !conflictKeys.has(key);
  });

  return {
    matched,
    conflicts,
    ambiguous,
    unmatchedQuestions,
    unmatchedAnswers: [...parsed.unmatched, ...unmatchedAnswers],
    answerConflicts: parsed.conflicts,
    duplicateAnswers: parsed.duplicates,
  };
}
