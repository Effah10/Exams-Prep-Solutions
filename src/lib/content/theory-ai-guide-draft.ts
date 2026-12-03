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
  /** Saved marking points specifically for this part/subpart, when known. */
  savedPoints?: PaperAnswerReviewPoint[] | null;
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

const HEADING_LEAD_RE =
  /^(uses|applications|precautions|functions|importance|advantages|disadvantages|reasons|causes|effects|ways|steps|methods|types|examples|factors|characteristics|properties|features|benefits|roles|sources|conditions|differences|similarities|noble\s+gases\s+present\s+in\s+the\s+air)\b/i;

const EXPLANATORY_VERB_RE =
  /\b(is|are|was|were|refers?\s+to|helps?|used\s+to|prevents?|allows?|enables?|causes?|produces?|involves?|consists?|means?|occurs?|forms?|converts?|transfers?|protects?|provides?|reduces?|increases?|removes?|destroys?|contains?)\b/i;

function contentWordSet(text: string): Set<string> {
  const stop = new Set([
    "a", "an", "the", "of", "in", "on", "to", "for", "by", "as", "at", "and", "or", "with", "from",
    "state", "name", "list", "give", "mention", "explain", "describe", "define", "what", "why", "how",
    "two", "three", "four", "five", "six", "any", "briefly", "used", "taken", "present",
  ]);
  return new Set(
    text
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !stop.has(w)),
  );
}

/**
 * Returns true for non-credit title/heading lines that restate a question prompt inside a DOCX
 * answer sheet (e.g. "Uses of DNA testing in humans.", "Noble gases present in the air",
 * "Precautions taken by farmers to minimize post-harvest losses of cereals in Ghana.").
 */
export function isNonCreditAnswerHeading(line: string, prompt?: string): boolean {
  const cleaned = cleanLine(line);
  if (!cleaned) return true;
  if (isHeadingOnlyTheoryAnswer(cleaned)) return true;
  if (cleaned.endsWith(":")) return true;
  const words = cleaned.split(/\s+/);
  if (words.length <= 18 && HEADING_LEAD_RE.test(cleaned) && !EXPLANATORY_VERB_RE.test(cleaned)) {
    return true;
  }
  if (prompt && words.length <= 18 && !EXPLANATORY_VERB_RE.test(cleaned)) {
    const lineWords = contentWordSet(cleaned);
    const promptWords = contentWordSet(prompt);
    if (lineWords.size >= 2 && promptWords.size >= 2) {
      let overlap = 0;
      for (const w of lineWords) {
        if (promptWords.has(w)) overlap += 1;
      }
      if (overlap / lineWords.size >= 0.7) return true;
    }
  }
  return false;
}

/**
 * Extracts saved marking points grouped by full normalized leaf part key (e.g. `a.i`, `b.i`, `c.ii`, `a`)
 * from `theory_marking_points` rows prefixed with `(a)(i) ...` or `(a) ...`.
 */
export function extractSavedPartGuideMap(
  points: readonly PaperAnswerReviewPoint[],
): Map<string, { points: PaperAnswerReviewPoint[]; answer: string; marks: number }> {
  const map = new Map<string, { points: PaperAnswerReviewPoint[]; answers: string[]; marks: number }>();
  for (const pt of points) {
    const raw = pt.text.trim();
    if (!raw) continue;
    let key: string | null = null;
    let body = raw;
    const partSub = raw.match(/^\(([a-h])\)\s*\((i{1,3}|iv|v|vi{0,3})\)\s*(.*)$/i);
    if (partSub) {
      key = `${partSub[1].toLowerCase()}.${partSub[2].toLowerCase()}`;
      body = partSub[3].trim();
    } else {
      const partOnly = raw.match(/^\(([a-h])\)\s*(.*)$/i);
      if (partOnly) {
        key = partOnly[1].toLowerCase();
        body = partOnly[2].trim();
      }
    }
    if (!key) continue;
    const cleanedBody = body.replace(/^Any\s+\d+\s+acceptable:\s*/i, "").trim();
    const entry = map.get(key) ?? { points: [], answers: [], marks: 0 };
    entry.points.push({ text: raw, marks: Number(pt.marks) || 0 });
    if (cleanedBody) entry.answers.push(cleanedBody);
    entry.marks += Number(pt.marks) || 0;
    map.set(key, entry);
  }
  const out = new Map<string, { points: PaperAnswerReviewPoint[]; answer: string; marks: number }>();
  for (const [k, v] of map.entries()) {
    out.set(k, {
      points: v.points,
      answer: v.answers.join("\n").trim(),
      marks: v.marks,
    });
  }
  return out;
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
}): { points: PaperAnswerReviewPoint[]; maximumMarks: number; creditCap: number | null; cleanedAnswer: string } {
  const { label, prompt, answer, sourceMarks } = input;
  const cap = detectPromptQuantityCap(prompt);

  // Vocabulary / synonym alternatives (e.g. "sneaked – went secretly; tiptoed"):
  // Acceptable alternatives for ONE response -> 1 single marking point, counted once!
  if (isVocabularyAlternativeAnswer(answer)) {
    const m = sourceMarks != null && sourceMarks > 0 ? sourceMarks : 1;
    const cleaned = cleanLine(answer);
    return {
      points: [{ text: `${label} ${cleaned}`.slice(0, 280), marks: m }],
      maximumMarks: m,
      creditCap: 1,
      cleanedAnswer: cleaned,
    };
  }

  const rawLines = answer
    .split(/\r?\n/)
    .map(cleanLine)
    .filter((l) => l.length > 0 && !isHeadingOnlyTheoryAnswer(l));

  // Exclude non-credit title/heading lines (e.g. "Uses of DNA testing in humans.",
  // "Noble gases present in the air") from credit-earning answers.
  const creditLines = rawLines.filter((l) => !isNonCreditAnswerHeading(l, prompt));
  const lines = creditLines.length > 0 ? creditLines : rawLines;
  const cleanedAnswer = lines.join("\n").trim();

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
      cleanedAnswer,
    };
  }

  const m = sourceMarks != null && sourceMarks > 0 ? sourceMarks : estimateMarksForPrompt(prompt, cleanedAnswer);
  const summary = lines.join(" — ").slice(0, 260);
  return {
    points: [{ text: `${label} ${summary}`.slice(0, 280), marks: m }],
    maximumMarks: m,
    creditCap: null,
    cleanedAnswer,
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
  /** Saved marking points (`theory_marking_points`) keyed by part label `(a)(i)` so approved/edited guides hydrate cleanly on reload. */
  savedGuidePoints?: readonly PaperAnswerReviewPoint[];
}): ProposedTheoryMarkingGuide {
  const rawSolution = (input.matchedSolution ?? "").trim();
  const cleanSolution = isHeadingOnlyTheoryAnswer(rawSolution) ? "" : rawSolution;
  const savedByPart = extractSavedPartGuideMap(input.savedGuidePoints ?? []);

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
        : savedByPart.size > 0
          ? Array.from(savedByPart.entries()).map(([key, saved]) => ({
              key,
              label: key.includes(".") ? key.split(".").pop()! : key,
              prompt: "",
              marks: saved.marks > 0 ? saved.marks : null,
              answer: saved.answer,
              savedPoints: saved.points,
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
      const savedForPart = leaf.savedPoints?.length
        ? {
            points: leaf.savedPoints,
            answer: leaf.answer ?? "",
            marks: leaf.savedPoints.reduce((sum, pt) => sum + (Number(pt.marks) || 0), 0),
          }
        : savedByPart.get(key) ?? null;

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
          : savedForPart && !isHeadingOnlyTheoryAnswer(savedForPart.answer)
            ? savedForPart.answer
            : "";

      const hasSourceMarks = leaf.marks != null && leaf.marks > 0;
      if (!hasSourceMarks && !(savedForPart && savedForPart.marks > 0)) anyAiEstimate = true;

      if (savedForPart && savedForPart.points.length > 0) {
        const partMarks = savedForPart.marks > 0 ? savedForPart.marks : hasSourceMarks ? leaf.marks! : estimateMarksForPrompt(leaf.prompt, candidateAnswer);
        partGuides.push({
          partKey: leaf.key,
          label,
          prompt: leaf.prompt,
          modelAnswer: candidateAnswer || savedForPart.answer,
          points: savedForPart.points,
          maximumMarks: partMarks,
          marksSource: hasSourceMarks ? "source" : "ai_estimate",
          creditCap: detectPromptQuantityCap(leaf.prompt),
          unresolved: false,
        });
        allPoints.push(...savedForPart.points);
        continue;
      }

      if (!candidateAnswer) {
        // DO NOT pretend this leaf is resolved; flag it!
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
        modelAnswer: built.cleanedAnswer || candidateAnswer,
        points: built.points,
        maximumMarks: built.maximumMarks,
        marksSource: hasSourceMarks ? "source" : "ai_estimate",
        creditCap: built.creditCap,
        unresolved: false,
      });
      allPoints.push(...built.points);
    }

    const proposedMaximum = partGuides.reduce((sum, p) => sum + p.maximumMarks, 0);
    const structuredFromParts = partGuides
      .filter((p) => p.modelAnswer.trim().length > 0)
      .map((p) => `${p.label} ${p.modelAnswer.trim()}`)
      .join("\n\n");
    const assembledModelAnswer = structuredFromParts || cleanSolution;

    return {
      modelAnswer: assembledModelAnswer,
      points: allPoints,
      parts: partGuides,
      proposedMaximum,
      marksSource: anyAiEstimate ? "ai_estimate" : "source",
      marksAreAiEstimate: anyAiEstimate,
      answerSource: cleanSolution || savedByPart.size > 0 ? "imported" : "ai",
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
