import {
  detectCreditCapFromStem,
  validateMarkingPoints,
  type MarksValidation,
} from "./marking-scheme.ts";

export type MarksSource = "printed" | "extracted" | "ai" | "manual";
export type AnswerSource = "staff" | "imported" | "ai" | "local" | "none";
export type SuggestionApproval = "unapproved" | "approved" | null;

export type PaperAnswerReviewPoint = {
  text: string;
  marks: number;
  /** When true, this row is an acceptable alternative beyond the credit cap (listed but not all earnable). */
  alternative?: boolean;
};

export type PaperAnswerFigure = {
  alt: string;
  src: string;
  /** True when alt/src indicate a missing or unreadable asset. */
  unreadable: boolean;
};

export type PaperAnswerPartReview = {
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

export type PaperAnswerReviewRow = {
  questionId: string;
  sourceNumber: number | null;
  displayOrder: number;
  paperPosition: number;
  promptSnippet: string;
  questionText: string;
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  /** Per-part breakdown for multi-part theory questions (prompt, model answer, marking points, subtotal). */
  parts?: PaperAnswerPartReview[];
  paperMarks: number | null;
  printedMarks: number | null;
  marksSource: MarksSource;
  answerSource: AnswerSource;
  suggestionApproval: SuggestionApproval;
  hasImportedSuggestion: boolean;
  importedSuggestion: string;
  /** Suggested marking points persisted with an unapproved draft (not staff-approved). */
  importedPoints: PaperAnswerReviewPoint[];
  hasStaffModelAnswer: boolean;
  hasStaffPoints: boolean;
  /**
   * Explicit staff approval of a usable answer + marking points.
   * Prompt-copied drafts and empty rubrics stay false so Suggest never looks approved.
   */
  staffApproved: boolean;
  /** Student-facing maximum for this question from the paper scheme / printed marks. */
  studentMaximum: number | null;
  /** Max earnable when stem says “state any N” even if the guide lists more answers. */
  creditCap: number | null;
  marksValidation: MarksValidation | null;
  /** Required diagram/table appears unreadable — do not invent content. */
  diagramFlag: "ok" | "unreadable" | null;
  figures: PaperAnswerFigure[];
  /** Markdown tables extracted as structured text for drafting (never invent values). */
  tableText: string | null;
  updatedAt: string;
};

export type PrepareMissingReport = {
  prepared: number;
  alreadyComplete: number;
  blocked: number;
  failed: number;
  flaggedUnreadable: number;
  zeroReason: "nothing_to_prepare" | "all_blocked" | "all_failed" | "all_complete" | null;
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

/** Bare digit placeholders like "1" are not usable marking criteria. */
export function isBareMarkPlaceholder(point: PaperAnswerReviewPoint): boolean {
  const text = point.text.trim();
  if (!text) return true;
  if (/^\d+(?:\.\d+)?$/.test(text)) return true;
  return false;
}

export function meaningfulPoints(points: readonly PaperAnswerReviewPoint[]): PaperAnswerReviewPoint[] {
  return points
    .map((point) => ({ text: point.text.trim(), marks: Number(point.marks) || 0 }))
    .filter((point) => point.text.length > 0 && point.marks > 0 && !isBareMarkPlaceholder(point));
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

/**
 * @deprecated Prefer validateMarkingPoints — silent rescale is not allowed.
 * Kept for callers that only need a draft suggestion before staff edit.
 */
export function capPointsToMaximum(points: PaperAnswerReviewPoint[], maximum: number | null): PaperAnswerReviewPoint[] {
  if (maximum == null || maximum <= 0 || !points.length) return points;
  const total = points.reduce((sum, point) => sum + point.marks, 0);
  if (total <= maximum) return points;
  // Do not rescale — return points unchanged; callers must flag mismatch.
  return points;
}

/** Flag when point totals disagree with the scheme maximum (no silent rescale). */
export function validatePointsAgainstScheme(
  points: PaperAnswerReviewPoint[],
  maximum: number | null,
  creditCap: number | null = null,
): MarksValidation {
  return validateMarkingPoints({ points, maximum, creditCap });
}

function normalizeComparable(text: string): string {
  return text
    .toLowerCase()
    .replace(/!\[[^\]]*\]\([^)]+\)/g, " ")
    .replace(/[*_`#|>\-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** True when candidate text is mostly copied from the prompt (headings, stem, table labels). */
export function isPromptDerivedText(questionText: string, candidate: string): boolean {
  const answer = normalizeComparable(candidate);
  const prompt = normalizeComparable(questionText);
  if (!answer || answer.length < 12) return false;
  if (answer.startsWith("draft answer based on the question:")) return true;
  if (prompt.includes(answer) && answer.length >= 24) return true;
  if (answer.includes(prompt) && prompt.length >= 40) return true;
  const promptTokens = new Set(prompt.split(" ").filter((token) => token.length > 3));
  if (!promptTokens.size) return false;
  const answerTokens = answer.split(" ").filter((token) => token.length > 3);
  if (answerTokens.length < 4) return false;
  const overlap = answerTokens.filter((token) => promptTokens.has(token)).length;
  return overlap / answerTokens.length >= 0.72;
}

/**
 * Parse markdown figures. "Recovered figure for paragraph N" is a recovery caption for a
 * working eps-asset — not an unreadable image. Mark unreadable only when the asset is
 * missing/broken or the alt explicitly says the figure cannot be shown.
 */
export function extractFigures(questionText: string): PaperAnswerFigure[] {
  return [...questionText.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)].map((match) => {
    const alt = String(match[1] ?? "");
    const src = String(match[2] ?? "").trim();
    const hasAsset = Boolean(src) && src !== "#" && !/missing|broken/i.test(src);
    const recoveryCaption = /^recovered figure(?:\s+for\s+paragraph\s+\d+)?$/i.test(alt.trim());
    const altSaysUnavailable = /unreadable|missing|corrupt|placeholder|unavailable/i.test(alt);
    const unreadable = !hasAsset || (altSaysUnavailable && !recoveryCaption);
    return { alt, src, unreadable };
  });
}

/** Detect unreadable required figures in question markdown. */
export function detectDiagramFlag(questionText: string): "ok" | "unreadable" | null {
  const figures = extractFigures(questionText);
  if (!figures.length) return null;
  return figures.some((figure) => figure.unreadable) ? "unreadable" : "ok";
}

/** Pull markdown pipe tables into plain structured text for drafting. */
export function extractTableText(questionText: string): string | null {
  const lines = questionText.replace(/\r\n/g, "\n").split("\n");
  const blocks: string[] = [];
  let current: string[] = [];
  const flush = () => {
    if (current.length >= 2) blocks.push(current.join("\n"));
    current = [];
  };
  for (const line of lines) {
    if (/^\s*\|.+\|\s*$/.test(line) || /^\s*\|?\s*:?-{3,}/.test(line)) {
      current.push(line.trim());
    } else {
      flush();
    }
  }
  flush();
  if (!blocks.length) return null;
  return blocks
    .map((block) =>
      block
        .split("\n")
        .filter((line) => !/^\s*\|?\s*:?-{3,}/.test(line))
        .map((line) =>
          line
            .replace(/^\||\|$/g, "")
            .split("|")
            .map((cell) => cell.trim())
            .filter(Boolean)
            .join(" | "),
        )
        .filter(Boolean)
        .join("\n"),
    )
    .join("\n\n");
}

/** Staff-approved only when answer and points are present and not prompt copies. */
export function isUsableStaffRubric(
  questionText: string,
  modelAnswer: string,
  points: readonly PaperAnswerReviewPoint[],
): boolean {
  const usablePoints = meaningfulPoints(points).filter((point) => !isPromptDerivedText(questionText, point.text));
  if (!modelAnswer.trim() || !usablePoints.length) return false;
  if (isPromptDerivedText(questionText, modelAnswer)) return false;
  return true;
}

/**
 * Draft answer + points for an incomplete question.
 * Prefer imported solutions; generate only what is missing from labelled parts.
 * Never invent diagram values; never award marks for prompt/heading copies.
 */
export function draftAnswerAndMarks(input: {
  questionText: string;
  importedSuggestion: string;
  importedPoints?: PaperAnswerReviewPoint[];
  existingAnswer: string;
  existingPoints: PaperAnswerReviewPoint[];
  maximum: number | null;
}): {
  modelAnswer: string;
  points: PaperAnswerReviewPoint[];
  answerSource: AnswerSource;
  diagramFlag: "ok" | "unreadable" | null;
  creditCap: number | null;
  blockedReason: "unreadableDiagram" | "nothing_to_draft" | null;
} {
  const diagramFlag = detectDiagramFlag(input.questionText);
  const maximum = input.maximum;
  const creditCap = detectCreditCapFromStem(input.questionText, 1, maximum);
  const tableText = extractTableText(input.questionText);
  const existingAnswer = input.existingAnswer.trim();
  const existingPoints = meaningfulPoints(input.existingPoints).filter(
    (point) => !isPromptDerivedText(input.questionText, point.text),
  );
  const importedSuggestion = input.importedSuggestion.trim();
  const importedPoints = meaningfulPoints(input.importedPoints ?? []).filter(
    (point) => !isPromptDerivedText(input.questionText, point.text),
  );

  if (diagramFlag === "unreadable" && !existingAnswer && !importedSuggestion) {
    return {
      modelAnswer: "",
      points: [],
      answerSource: "none",
      diagramFlag,
      creditCap,
      blockedReason: "unreadableDiagram",
    };
  }

  if (existingAnswer && !isPromptDerivedText(input.questionText, existingAnswer) && existingPoints.length) {
    return {
      modelAnswer: existingAnswer,
      points: existingPoints,
      answerSource: "staff",
      diagramFlag,
      creditCap,
      blockedReason: null,
    };
  }

  if (importedSuggestion && !isPromptDerivedText(input.questionText, importedSuggestion)) {
    const answer = existingAnswer && !isPromptDerivedText(input.questionText, existingAnswer)
      ? existingAnswer
      : importedSuggestion;
    const points = existingPoints.length
      ? existingPoints
      : importedPoints.length
        ? importedPoints
        : suggestMarkingPointsFromAnswer(answer, creditCap ?? maximum, input.questionText);
    if (!answer || !points.length) {
      return { modelAnswer: answer, points, answerSource: "imported", diagramFlag, creditCap, blockedReason: "nothing_to_draft" };
    }
    return {
      modelAnswer: answer,
      points,
      answerSource: existingAnswer && !isPromptDerivedText(input.questionText, existingAnswer) ? "staff" : "imported",
      diagramFlag,
      creditCap,
      blockedReason: null,
    };
  }

  // Structured draft from labelled parts only — never paste the whole stem as the answer.
  const parts = input.questionText
    .replace(/\r\n/g, "\n")
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, "").trim())
    .filter((line) => /^\(?[ivx0-9]+[).]/i.test(line) || /^\([a-z]\)/i.test(line));

  const partPrompts = parts
    .map((text) => text.replace(/^\(?[ivx0-9a-z]+[).]\s*/i, "").trim())
    .filter((text) => text.length > 0 && !/^table\s*\d+/i.test(text));

  if (partPrompts.length) {
    const each =
      creditCap != null && creditCap > 0
        ? Math.max(0.25, Math.round((creditCap / partPrompts.length) * 100) / 100)
        : maximum != null && maximum > 0
          ? Math.max(0.25, Math.round((maximum / partPrompts.length) * 100) / 100)
          : 1;
    const points = partPrompts.map((prompt, index) => ({
      text: `Answer for part (${index + 1}): address — ${prompt.slice(0, 120)}`,
      marks: each,
    }));
    const contextBits = [
      tableText ? `Use this table data only (do not invent values):\n${tableText}` : null,
      diagramFlag === "ok" ? "A figure is attached — describe only what the figure shows; do not invent readings." : null,
    ].filter(Boolean);
    const modelAnswer = [
      ...contextBits,
      ...points.map((point, index) => `(${index + 1}) ${point.text}`),
    ].join("\n");
    return { modelAnswer, points, answerSource: "ai", diagramFlag, creditCap, blockedReason: null };
  }

  if (tableText) {
    const modelAnswer = `Using the table values only (do not invent figures):\n${tableText}\n\nDraft: state the required calculations or conclusions from those rows.`;
    const points = suggestMarkingPointsFromAnswer(modelAnswer, creditCap ?? maximum, input.questionText);
    if (points.length) {
      return { modelAnswer, points, answerSource: "ai", diagramFlag, creditCap, blockedReason: null };
    }
  }

  // Single-stem Define… prompts: only emit a real definition, never stem copies or generic rubric fillers.
  const stemDraft = draftFromWholeStem(input.questionText, creditCap ?? maximum);
  if (stemDraft) {
    return {
      modelAnswer: stemDraft.modelAnswer,
      points: stemDraft.points,
      answerSource: "local",
      diagramFlag,
      creditCap,
      blockedReason: null,
    };
  }

  return {
    modelAnswer: "",
    points: [],
    answerSource: "none",
    diagramFlag,
    creditCap,
    blockedReason: "nothing_to_draft",
  };
}

/**
 * Known secondary-school definitions for single-stem "Define…" prompts.
 * Unknown topics return null so Suggest shows an actionable nothing-to-draft message.
 */
const KNOWN_DEFINE_ANSWERS: Array<{ match: RegExp; answer: string; points: string[] }> = [
  {
    match: /price\s+elasticity\s+of\s+supply/i,
    answer:
      "Price elasticity of supply is the degree of responsiveness of quantity supplied of a commodity to a change in its price.",
    points: [
      "Defines price elasticity of supply as responsiveness of quantity supplied to a price change",
      "Mentions that the response is measured relative to the change in price",
    ],
  },
  {
    match: /opportunity\s+cost/i,
    answer:
      "Opportunity cost is the value of the next best alternative forgone when a choice is made.",
    points: [
      "Defines opportunity cost as the next best alternative forgone",
      "Links the idea to a choice between alternatives",
    ],
  },
  {
    match: /subsistence\s+farming/i,
    answer:
      "Subsistence farming is a system of farming in which the farmer produces mainly for the family's own consumption rather than for sale.",
    points: [
      "Defines subsistence farming as production mainly for family consumption",
      "Contrasts it with farming primarily for the market",
    ],
  },
  {
    match: /production\s+possibility\s+curve|production\s+possibility\s+frontier/i,
    answer:
      "A production possibility curve shows the maximum combinations of two goods that can be produced with available resources and technology.",
    points: [
      "States that the curve shows maximum combinations of two goods",
      "Assumes fixed resources and technology",
    ],
  },
];

/** Editable draft for a whole-question Define stem that has no (a)/(b) parts or table. */
function draftFromWholeStem(
  questionText: string,
  maximum: number | null,
): { modelAnswer: string; points: PaperAnswerReviewPoint[] } | null {
  const stem = questionText
    .replace(/\r\n/g, "\n")
    .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
    .replace(/[*_`#]+/g, "")
    .split(/\n+/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join(" ")
    .trim();
  if (stem.length < 8) return null;

  const defineMatch = stem.match(
    /^(?:define|what\s+is(?:\s+meant\s+by)?|explain\s+the\s+meaning\s+of)\s+(.+?)[.?!]?$/i,
  );
  if (!defineMatch) return null;

  const topic = defineMatch[1].replace(/[.]+$/, "").trim();
  const known = KNOWN_DEFINE_ANSWERS.find((entry) => entry.match.test(topic));
  if (!known) return null;

  const modelAnswer = known.answer;
  if (isPromptDerivedText(questionText, modelAnswer)) return null;

  const marksEach =
    maximum != null && maximum > 0
      ? Math.max(0.25, Math.round((maximum / known.points.length) * 100) / 100)
      : 1;
  const points = meaningfulPoints(known.points.map((text) => ({ text, marks: marksEach }))).filter(
    (point) => !isPromptDerivedText(questionText, point.text),
  );
  if (!points.length) return null;
  return { modelAnswer, points: capPointsToMaximum(points, maximum) };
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

/** Read marking points stored alongside an unapproved suggestion draft. */
export function suggestionPointsFromContent(content: unknown): PaperAnswerReviewPoint[] {
  if (!content || typeof content !== "object") return [];
  const raw = (content as { markingPoints?: unknown }).markingPoints;
  if (!Array.isArray(raw)) return [];
  return meaningfulPoints(
    raw.map((item) => {
      const row = item && typeof item === "object" ? (item as { text?: unknown; marks?: unknown }) : {};
      return { text: String(row.text ?? ""), marks: Number(row.marks) || 0 };
    }),
  );
}

export function buildSuggestionWorkingContent(
  modelAnswer: string,
  points: readonly PaperAnswerReviewPoint[],
  draftSource: AnswerSource = "local",
): {
  blocks: Array<{ text: string }>;
  markingPoints: Array<{ text: string; marks: number }>;
  draftSource: AnswerSource;
} {
  return {
    blocks: modelAnswer
      .split(/\n+/)
      .map((text) => text.trim())
      .filter(Boolean)
      .map((text) => ({ text })),
    markingPoints: meaningfulPoints(points).map((point) => ({ text: point.text, marks: point.marks })),
    draftSource,
  };
}

/** Read the persisted Suggest/prepare source from a review-draft working_content payload. */
export function suggestionDraftSource(content: unknown): AnswerSource | null {
  if (!content || typeof content !== "object") return null;
  const raw = (content as { draftSource?: unknown }).draftSource;
  if (raw === "staff" || raw === "imported" || raw === "ai" || raw === "local" || raw === "none") return raw;
  return null;
}

/** Propose marking points from an existing answer when none were supplied. */
export function suggestMarkingPointsFromAnswer(
  answer: string,
  maximum: number | null,
  questionText = "",
): PaperAnswerReviewPoint[] {
  const trimmed = answer.replace(/\r\n/g, "\n").trim();
  if (!trimmed) return [];
  const lines = trimmed
    .split(/\n+/)
    .map((line) => line.replace(/^[-*•]\s+/, "").replace(/^\d+[.)]\s+/, "").trim())
    .filter(Boolean)
    .filter((line) => !questionText || !isPromptDerivedText(questionText, line));
  const parts =
    lines.length > 1
      ? lines
      : trimmed
          .split(/(?<=[.!?])\s+(?=[A-Z(])/)
          .map((part) => part.trim())
          .filter((part) => part.length > 8)
          .filter((part) => !questionText || !isPromptDerivedText(questionText, part));
  const chunks = parts.length ? parts : [];
  if (!chunks.length) return [];
  const each =
    maximum != null && maximum > 0 ? Math.max(0.25, Math.round((maximum / chunks.length) * 100) / 100) : 1;
  return capPointsToMaximum(
    chunks.map((text) => ({ text, marks: each })),
    maximum,
  );
}

export function summarizePrepareReport(input: {
  prepared: number;
  alreadyComplete: number;
  blocked: number;
  failed: number;
}): PrepareMissingReport["zeroReason"] {
  if (input.prepared > 0) return null;
  if (input.alreadyComplete > 0 && input.blocked === 0 && input.failed === 0) return "all_complete";
  if (input.blocked > 0 && input.failed === 0 && input.alreadyComplete === 0) return "all_blocked";
  if (input.failed > 0 && input.blocked === 0 && input.alreadyComplete === 0) return "all_failed";
  if (input.alreadyComplete === 0 && input.blocked === 0 && input.failed === 0) return "nothing_to_prepare";
  return "nothing_to_prepare";
}

export function totalMarks(points: readonly PaperAnswerReviewPoint[]): number {
  return meaningfulPoints(points).reduce((sum, point) => sum + point.marks, 0);
}
