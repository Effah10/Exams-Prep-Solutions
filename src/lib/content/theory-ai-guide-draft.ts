import type { PaperAnswerReviewPoint } from "./paper-answers-review.ts";
import {
  detectPromptQuantityCap,
  isHeadingOnlyTheoryAnswer,
  isVocabularyAlternativeAnswer,
} from "../import/theory-solution-import.ts";

export type TheoryGuidePartInput = {
  key: string;
  label: string | null;
  prompt: string;
  marks: number | null;
  /** Matched or existing answer specifically for this part/subpart, when known. */
  answer?: string | null;
};

export type ProposedTheoryPartGuide = {
  partKey: string;
  label: string;
  prompt: string;
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  maximumMarks: number;
  marksSource: "source" | "ai_estimate";
  creditCap: number | null;
  unresolved: boolean;
};

export type ProposedTheoryMarkingGuide = {
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  parts: ProposedTheoryPartGuide[];
  proposedMaximum: number;
  marksSource: "source" | "ai_estimate";
  marksAreAiEstimate: boolean;
  answerSource: "imported" | "ai";
  unresolvedPartKeys: string[];
};

function cleanLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function estimateMarksForPrompt(prompt: string, answerText: string): number {
  const cap = detectPromptQuantityCap(prompt);
  if (cap != null) return cap;
  if (isVocabularyAlternativeAnswer(answerText)) return 1;
  const lower = prompt.toLowerCase();
  if (/\b(another\s+word\s+or\s+phrase|replace\s+each|grammatical\s+name\s+and\s+function)\b/.test(lower)) {
    return /\bname\s+and\s+function\b/.test(lower) ? 2 : 1;
  }
  if (/\b(explain|describe|discuss|compare|distinguish|calculate|determine|derive)\b/.test(lower)) {
    return 3;
  }
  if (/\b(define|what is|what are|state)\b/.test(lower)) {
    return 2;
  }
  return 2;
}

function formatPartLabel(key: string): string {
  const segs = key.split(".").filter(Boolean);
  return segs.map((s) => `(${s})`).join("");
}

function parseMatchedSolutionByPart(solutionText: string): Map<string, string> {
  const byKey = new Map<string, string>();
  const clean = solutionText.replace(/\r\n?/g, "\n").trim();
  if (!clean || isHeadingOnlyTheoryAnswer(clean)) return byKey;

  const lines = clean.split("\n");
  let activePart: string | null = null;
  let activeSub: string | null = null;
  const buckets = new Map<string, string[]>();

  const pushLine = (key: string, text: string) => {
    const t = text.trim();
    if (!t || isHeadingOnlyTheoryAnswer(t)) return;
    const arr = buckets.get(key) ?? [];
    arr.push(t);
    buckets.set(key, arr);
  };

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || isHeadingOnlyTheoryAnswer(line)) continue;

    // Matches "(a)(i) text" or "(a) text" or "(a)"
    const partSub = line.match(/^\(([a-h])\)\s*\((i{1,3}|iv|v|vi{0,3})\)\s*(.*)$/i);
    if (partSub) {
      activePart = partSub[1].toLowerCase();
      activeSub = partSub[2].toLowerCase();
      if (partSub[3].trim()) pushLine(`${activePart}.${activeSub}`, partSub[3]);
      continue;
    }

    const partOnly = line.match(/^\(([a-h])\)\s*(.*)$/i);
    if (partOnly) {
      activePart = partOnly[1].toLowerCase();
      activeSub = null;
      if (partOnly[2].trim()) pushLine(activePart, partOnly[2]);
      continue;
    }

    const subOnly = line.match(/^\((i{1,3}|iv|v|vi{0,3})\)\s*(.*)$/i);
    if (subOnly && activePart) {
      activeSub = subOnly[1].toLowerCase();
      if (subOnly[2].trim()) pushLine(`${activePart}.${activeSub}`, subOnly[2]);
      continue;
    }

    if (activePart) {
      const key = activeSub ? `${activePart}.${activeSub}` : activePart;
      pushLine(key, line);
    }
  }

  for (const [key, arr] of buckets.entries()) {
    const joined = arr.join("\n").trim();
    if (joined && !isHeadingOnlyTheoryAnswer(joined)) {
      byKey.set(key, joined);
    }
  }
  return byKey;
}

function buildPointsForSinglePart(input: {
  partKey: string;
  label: string;
  prompt: string;
  answer: string;
  sourceMarks: number | null;
}): { points: PaperAnswerReviewPoint[]; maximumMarks: number; creditCap: number | null } {
  const { label, prompt, answer, sourceMarks } = input;
  const cap = detectPromptQuantityCap(prompt);

  // Vocabulary / synonym alternatives (e.g. "sneaked – went secretly; tiptoed"):
  // Acceptable alternatives for ONE response -> 1 single marking point, counted once!
  if (isVocabularyAlternativeAnswer(answer)) {
    const m = sourceMarks != null && sourceMarks > 0 ? sourceMarks : 1;
    return {
      points: [{ text: `${label} ${cleanLine(answer)}`.slice(0, 280), marks: m }],
      maximumMarks: m,
      creditCap: 1,
    };
  }

  const lines = answer
    .split(/\r?\n/)
    .map(cleanLine)
    .filter((l) => l.length > 0 && !isHeadingOnlyTheoryAnswer(l));

  // If question asks for "any N" and source lists >= N examples:
  // Show all acceptable examples, cap the award at N!
  if (cap != null && cap > 0) {
    const m = sourceMarks != null && sourceMarks > 0 ? sourceMarks : cap;
    const summary = lines.join("; ").slice(0, 260);
    const pointText = `${label} Any ${cap} acceptable: ${summary}`.slice(0, 280);
    return {
      points: [{ text: pointText, marks: m }],
      maximumMarks: m,
      creditCap: cap,
    };
  }

  const m = sourceMarks != null && sourceMarks > 0 ? sourceMarks : estimateMarksForPrompt(prompt, answer);
  const summary = lines.join(" — ").slice(0, 260);
  return {
    points: [{ text: `${label} ${summary}`.slice(0, 280), marks: m }],
    maximumMarks: m,
    creditCap: null,
  };
}

/**
 * Builds a proposed theory marking guide from the question, its subparts, and any matched source solution.
 * - Rejects heading-only answers (e.g. "Answers to Comprehension 2").
 * - Counts each award once (vocabulary synonyms = 1 award; "any N" lists capped at N).
 * - Preserves official source marks when present; otherwise labels AI-proposed allocations as estimates.
 * - Never crushes a multi-part question's points down to a small placeholder paper mark (e.g. 2 marks).
 */
export function buildProposedTheoryMarkingGuide(input: {
  questionText: string;
  parts: readonly TheoryGuidePartInput[];
  matchedSolution: string | null;
  sourceMaximum: number | null;
  /** True only when `sourceMaximum` came from printed question marks (not a default placeholder). */
  sourceMaximumIsPrinted?: boolean;
}): ProposedTheoryMarkingGuide {
  const rawSolution = (input.matchedSolution ?? "").trim();
  const cleanSolution = isHeadingOnlyTheoryAnswer(rawSolution) ? "" : rawSolution;

  const dbLeafParts = input.parts.filter(
    (p) => !input.parts.some((other) => other.key !== p.key && other.key.startsWith(`${p.key}.`)),
  );
  const parsedByKey = parseMatchedSolutionByPart(cleanSolution);
  // If an existing saved draft has no theory_question_parts rows yet, synthesize leaf parts
  // from the structured solution keys (e.g. (a), (b), (e)(i)..(vi)) so every part gets its own
  // model answer, marking point(s), and subtotal rather than collapsing into a single 2-mark block.
  const leafParts: TheoryGuidePartInput[] =
    dbLeafParts.length > 0
      ? dbLeafParts
      : parsedByKey.size > 0
        ? Array.from(parsedByKey.entries()).map(([key, answer]) => ({
            key,
            label: key.includes(".") ? key.split(".").pop()! : key,
            prompt: "",
            marks: null,
            answer,
          }))
        : [];

  // Case 1: Multi-part question with leaf parts — build per-part guides so every answerable part is accounted for
  if (leafParts.length > 0) {
    const partGuides: ProposedTheoryPartGuide[] = [];
    const allPoints: PaperAnswerReviewPoint[] = [];
    const unresolvedPartKeys: string[] = [];
    let anyAiEstimate = false;

    for (const leaf of leafParts) {
      const key = leaf.key.toLowerCase();
      const label = formatPartLabel(key);
      const parentKey = key.includes(".") ? key.split(".")[0] : key;
      const directAnswer = (leaf.answer ?? "").trim();
      const parsedAnswer =
        parsedByKey.get(key) ??
        // Collect child keys like a.i..a.iv if leaf is `a` (e.g. Comprehension 2(a))
        Array.from(parsedByKey.entries())
          .filter(([k]) => k.startsWith(`${key}.`))
          .map(([k, v]) => `(${k.split(".")[1]}) ${v}`)
          .join("\n")
          .trim() ??
        "";

      const candidateAnswer = !isHeadingOnlyTheoryAnswer(directAnswer)
        ? directAnswer
        : !isHeadingOnlyTheoryAnswer(parsedAnswer)
          ? parsedAnswer
          : "";

      const hasSourceMarks = leaf.marks != null && leaf.marks > 0;
      if (!hasSourceMarks) anyAiEstimate = true;

      if (!candidateAnswer) {
        // Check if parentKey has unsplit prose — DO NOT pretend this leaf is resolved; flag it!
        unresolvedPartKeys.push(leaf.key);
        partGuides.push({
          partKey: leaf.key,
          label,
          prompt: leaf.prompt,
          modelAnswer: "",
          points: [],
          maximumMarks: hasSourceMarks ? leaf.marks! : estimateMarksForPrompt(leaf.prompt, ""),
          marksSource: hasSourceMarks ? "source" : "ai_estimate",
          creditCap: detectPromptQuantityCap(leaf.prompt),
          unresolved: true,
        });
        continue;
      }

      const built = buildPointsForSinglePart({
        partKey: leaf.key,
        label,
        prompt: leaf.prompt,
        answer: candidateAnswer,
        sourceMarks: hasSourceMarks ? leaf.marks : null,
      });

      partGuides.push({
        partKey: leaf.key,
        label,
        prompt: leaf.prompt,
        modelAnswer: candidateAnswer,
        points: built.points,
        maximumMarks: built.maximumMarks,
        marksSource: hasSourceMarks ? "source" : "ai_estimate",
        creditCap: built.creditCap,
        unresolved: false,
      });
      allPoints.push(...built.points);
    }

    const proposedMaximum = partGuides.reduce((sum, p) => sum + p.maximumMarks, 0);
    const assembledModelAnswer =
      cleanSolution ||
      partGuides
        .filter((p) => p.modelAnswer)
        .map((p) => `${p.label} ${p.modelAnswer}`)
        .join("\n\n");

    return {
      modelAnswer: assembledModelAnswer,
      points: allPoints,
      parts: partGuides,
      proposedMaximum,
      marksSource: anyAiEstimate ? "ai_estimate" : "source",
      marksAreAiEstimate: anyAiEstimate,
      answerSource: cleanSolution ? "imported" : "ai",
      unresolvedPartKeys,
    };
  }

  // Case 2: Single-part theory question (no nested parts)
  const cap = detectPromptQuantityCap(input.questionText);
  const useSourceMax =
    input.sourceMaximum != null &&
    input.sourceMaximum > 0 &&
    (input.sourceMaximumIsPrinted || input.sourceMaximum >= 2);
  const maxMarks = useSourceMax
    ? input.sourceMaximum!
    : cap ?? estimateMarksForPrompt(input.questionText, cleanSolution);

  if (!cleanSolution) {
    return {
      modelAnswer: "",
      points: [],
      parts: [],
      proposedMaximum: maxMarks,
      marksSource: useSourceMax ? "source" : "ai_estimate",
      marksAreAiEstimate: !useSourceMax,
      answerSource: "ai",
      unresolvedPartKeys: ["main"],
    };
  }

  const lines = cleanSolution
    .split(/\r?\n/)
    .map(cleanLine)
    .filter((l) => l.length > 0 && !isHeadingOnlyTheoryAnswer(l));
  const points: PaperAnswerReviewPoint[] = [
    {
      text: (cap ? `Any ${cap} acceptable: ${lines.join("; ")}` : lines.join(" — ")).slice(0, 280),
      marks: maxMarks,
    },
  ];

  return {
    modelAnswer: cleanSolution,
    points,
    parts: [],
    proposedMaximum: maxMarks,
    marksSource: useSourceMax ? "source" : "ai_estimate",
    marksAreAiEstimate: !useSourceMax,
    answerSource: "imported",
    unresolvedPartKeys: [],
  };
}
