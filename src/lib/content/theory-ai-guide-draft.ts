import type { PaperAnswerReviewPoint } from "./paper-answers-review.ts";

export type TheoryGuidePartInput = {
  key: string;
  label: string | null;
  prompt: string;
  marks: number | null;
};

export type ProposedTheoryMarkingGuide = {
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  proposedMaximum: number;
  marksSource: "source" | "ai_estimate";
  marksAreAiEstimate: boolean;
  answerSource: "imported" | "ai";
};

function cleanLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function estimateMarksForPrompt(prompt: string): number {
  const lower = prompt.toLowerCase();
  const countMatch = lower.match(/\b(two|three|four|five|six|\d+)\b/);
  if (countMatch) {
    const map: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6 };
    const n = map[countMatch[1]] ?? Number(countMatch[1]);
    if (Number.isFinite(n) && n >= 2 && n <= 8) return n;
  }
  if (/\b(explain|describe|discuss|compare|distinguish|calculate|determine|derive)\b/.test(lower)) {
    return 3;
  }
  if (/\b(define|what is|what are|state)\b/.test(lower)) {
    return 2;
  }
  return 2;
}

function splitSolutionIntoPoints(
  solutionText: string,
  parts: readonly TheoryGuidePartInput[],
  sourceMaximum: number | null,
): { points: PaperAnswerReviewPoint[]; marksAreAiEstimate: boolean } {
  const leafParts = parts.filter(
    (p) => !parts.some((other) => other.key !== p.key && other.key.startsWith(`${p.key}.`)),
  );
  const rawSections = solutionText
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((s) => s.trim())
    .filter(Boolean);

  const points: PaperAnswerReviewPoint[] = [];
  const hasSourcePartMarks = leafParts.some((p) => p.marks != null && p.marks > 0);

  if (rawSections.length > 0) {
    for (const section of rawSections) {
      const lines = section.split("\n").map(cleanLine).filter(Boolean);
      const headerMatch = lines[0]?.match(/^\(([a-h])\)(?:\(([ivx]+)\))?\s*(.*)$/i);
      const partLetter = headerMatch?.[1]?.toLowerCase() ?? null;
      const subLabel = headerMatch?.[2]?.toLowerCase() ?? null;
      const bodyLines = headerMatch
        ? [headerMatch[3], ...lines.slice(1)].map(cleanLine).filter(Boolean)
        : lines;

      if (bodyLines.length === 0) continue;

      const matchingLeaf = partLetter
        ? leafParts.find((p) => {
            const k = p.key.toLowerCase();
            return subLabel ? k === `${partLetter}.${subLabel}` : k === partLetter;
          })
        : null;
      const childLeaves =
        partLetter && !subLabel
          ? leafParts.filter((p) => p.key.toLowerCase().startsWith(`${partLetter}.`))
          : [];

      if (childLeaves.length > 1 && bodyLines.length >= 2) {
        // Create distinct marking criteria from the matched solution lines for this part
        const perCriterionMarks =
          matchingLeaf?.marks ??
          (childLeaves.every((c) => c.marks != null && c.marks > 0)
            ? null
            : null);
        const usableLines = bodyLines.filter((l) => l.length >= 4).slice(0, Math.max(childLeaves.length + 2, 6));
        for (let i = 0; i < usableLines.length; i += 1) {
          const leaf = childLeaves[Math.min(i, childLeaves.length - 1)];
          const m = perCriterionMarks ?? (leaf?.marks != null && leaf.marks > 0 ? leaf.marks : 1);
          points.push({
            text: `(${partLetter}) ${usableLines[i]}`.slice(0, 280),
            marks: m,
          });
        }
      } else {
        const prefix = partLetter ? (subLabel ? `(${partLetter})(${subLabel}) ` : `(${partLetter}) `) : "";
        const summary = bodyLines.join(" — ").slice(0, 280);
        const marks =
          matchingLeaf?.marks != null && matchingLeaf.marks > 0
            ? matchingLeaf.marks
            : childLeaves.reduce((sum, c) => sum + (c.marks ?? 0), 0) ||
              estimateMarksForPrompt(matchingLeaf?.prompt ?? summary);
        points.push({ text: `${prefix}${summary}`, marks });
      }
    }
  }

  // If no solution text was available, derive proposed marking criteria from the question's subparts
  if (points.length === 0) {
    if (leafParts.length > 0) {
      for (const leaf of leafParts) {
        const marks = leaf.marks != null && leaf.marks > 0 ? leaf.marks : estimateMarksForPrompt(leaf.prompt);
        points.push({
          text: `(${leaf.key}) Accurate response addressing: ${cleanLine(leaf.prompt).slice(0, 220)}`,
          marks,
        });
      }
    } else {
      const m = sourceMaximum != null && sourceMaximum > 0 ? sourceMaximum : 4;
      points.push({
        text: "Clear, accurate explanation addressing the core concept(s) and key points required by the question.",
        marks: m,
      });
    }
  }

  // Scale or cap to sourceMaximum if an official source maximum is known
  if (sourceMaximum != null && sourceMaximum > 0) {
    const sum = points.reduce((acc, p) => acc + p.marks, 0);
    if (sum > sourceMaximum) {
      let remaining = sourceMaximum;
      const capped: PaperAnswerReviewPoint[] = [];
      for (const p of points) {
        if (remaining <= 0) break;
        const m = Math.min(p.marks, remaining);
        capped.push({ text: p.text, marks: m });
        remaining -= m;
      }
      return { points: capped, marksAreAiEstimate: false };
    }
    if (sum < sourceMaximum && points.length > 0) {
      const diff = sourceMaximum - sum;
      points[0] = { ...points[0], marks: points[0].marks + diff };
    }
    return { points, marksAreAiEstimate: false };
  }

  return { points, marksAreAiEstimate: !hasSourcePartMarks };
}

/**
 * Builds a proposed theory marking guide from the question, its subparts, and any matched source solution.
 * Preserves official source marks when present; otherwise proposes AI-estimated marks clearly flagged as estimates.
 */
export function buildProposedTheoryMarkingGuide(input: {
  questionText: string;
  parts: readonly TheoryGuidePartInput[];
  matchedSolution: string | null;
  sourceMaximum: number | null;
}): ProposedTheoryMarkingGuide {
  const cleanSolution = (input.matchedSolution ?? "").trim();
  const { points, marksAreAiEstimate } = splitSolutionIntoPoints(
    cleanSolution,
    input.parts,
    input.sourceMaximum,
  );
  const proposedMaximum = points.reduce((sum, p) => sum + p.marks, 0);

  let modelAnswer = cleanSolution;
  if (!modelAnswer) {
    const leafParts = input.parts.filter(
      (p) => !input.parts.some((other) => other.key !== p.key && other.key.startsWith(`${p.key}.`)),
    );
    if (leafParts.length > 0) {
      modelAnswer = leafParts
        .map((leaf) => `(${leaf.key}) Expected response covering: ${cleanLine(leaf.prompt)}`)
        .join("\n\n");
    } else {
      modelAnswer = `Expected response covering key scientific/subject concepts for: ${cleanLine(input.questionText).slice(0, 300)}`;
    }
  }

  return {
    modelAnswer,
    points,
    proposedMaximum,
    marksSource: marksAreAiEstimate ? "ai_estimate" : "source",
    marksAreAiEstimate,
    answerSource: cleanSolution ? "imported" : "ai",
  };
}
