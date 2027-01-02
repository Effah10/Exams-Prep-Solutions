import { parsePracticeSession } from "../practice/rpc-parse.ts";
import {
  isTheoryPastPaper,
  parseTheoryChoiceGroups,
  type AnyPastPaperSession,
  type PastPaperSectionState,
  type PastPaperSession,
  type PastPaperTheoryReviewItem,
  type TheoryAnswerNode,
  type TheoryAssessmentResult,
  type TheoryPastPaperQuestion,
  type TheoryPastPaperSession,
  type TheoryQuestionResult,
  type TheoryResponseMap,
} from "./types.ts";

function numberOrNull(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export function parseNodes(raw: unknown): TheoryAnswerNode[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const node = item as Record<string, unknown>;
    const key = node.key == null ? "" : String(node.key);
    return [{
      key,
      parentKey: node.parentKey == null ? null : String(node.parentKey),
      label: node.label == null ? null : String(node.label),
      prompt: String(node.prompt ?? ""),
      marks: numberOrNull(node.marks),
      answerable: node.answerable === true,
      depth: Number(node.depth) || 0,
      displayOrder: Number(node.displayOrder) || 0,
    }];
  });
}

function parseResponses(raw: unknown): TheoryResponseMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).flatMap(([key, value]) => {
    if (!value || typeof value !== "object") return [];
    const row = value as Record<string, unknown>;
    return [[key, { text: String(row.text ?? ""), revision: Number(row.revision) || 0 }]];
  }));
}

function parseMarkMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw as Record<string, unknown>).flatMap(([key, value]) => {
    const parsed = numberOrNull(value);
    return parsed === null ? [] : [[key, parsed]];
  }));
}

function parseQuestionResult(raw: unknown): TheoryQuestionResult | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const awarded = numberOrNull(row.awarded);
  const maximum = numberOrNull(row.maximum);
  const comment = typeof row.comment === "string" && row.comment.trim() ? row.comment : null;
  const marks = parseMarkMap(row.marks);
  if (awarded === null && maximum === null && !comment && Object.keys(marks).length === 0) return null;
  return { awarded, maximum, marks, comment };
}

export function parseTheoryAssessmentResult(raw: unknown): TheoryAssessmentResult | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (row.status === "awaiting") return { status: "awaiting" };
  if (row.status !== "marked") return null;
  const awarded = numberOrNull(row.awarded) ?? numberOrNull(row.awardedTotal);
  const maximum = numberOrNull(row.maximum) ?? numberOrNull(row.maximumTotal);
  const percentage = numberOrNull(row.percentage);
  if (awarded === null || maximum === null || maximum <= 0 || percentage === null) return null;
  const breakdown = row.scoreBreakdown && typeof row.scoreBreakdown === "object"
    ? (row.scoreBreakdown as Record<string, unknown>)
    : row.breakdown && typeof row.breakdown === "object"
      ? (row.breakdown as Record<string, unknown>)
      : null;
  const weightingMode = breakdown?.weightingMode === "components" ? "components" : "unweighted";
  const componentsRaw = Array.isArray(breakdown?.components) ? breakdown.components : [];
  const components = componentsRaw
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const c = item as Record<string, unknown>;
      const earned = numberOrNull(c.earned);
      const attainable = numberOrNull(c.attainable);
      const contribution = numberOrNull(c.contribution);
      const weightPercent = numberOrNull(c.weightPercent);
      if (earned == null || attainable == null || contribution == null || weightPercent == null) return null;
      return {
        key: String(c.key ?? ""),
        label: String(c.label ?? c.key ?? ""),
        weightPercent,
        earned,
        attainable,
        contribution,
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  const breakdownPercentage = numberOrNull(breakdown?.percentage);
  const resolvedPercentage =
    weightingMode === "components" && breakdownPercentage != null ? breakdownPercentage : percentage;
  return {
    status: "marked",
    awarded,
    maximum,
    percentage: resolvedPercentage,
    assessedAt: row.assessedAt ? String(row.assessedAt) : null,
    resultLabel: "practicePaperPercentage",
    weightingMode,
    components,
    rawEarned: numberOrNull(breakdown?.rawEarned) ?? (weightingMode === "components" ? awarded : null),
    rawAttainable: numberOrNull(breakdown?.rawAttainable) ?? (weightingMode === "components" ? maximum : null),
    rawPercentage: numberOrNull(breakdown?.rawPercentage),
  };
}

/** Merge a saved / RPC score breakdown onto a marked assessment (weighted wins). */
export function applyScoreBreakdown(
  assessment: TheoryAssessmentResult,
  breakdown: unknown,
): TheoryAssessmentResult {
  if (assessment.status !== "marked" || !breakdown || typeof breakdown !== "object") return assessment;
  const enriched = parseTheoryAssessmentResult({
    status: "marked",
    awarded: assessment.awarded,
    maximum: assessment.maximum,
    percentage: assessment.percentage,
    assessedAt: assessment.assessedAt,
    scoreBreakdown: breakdown,
  });
  return enriched ?? assessment;
}

function parseSectionState(raw: unknown): PastPaperSectionState | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  if (row.mode !== "sectioned") return null;
  const active = row.activeSection;
  if (active !== "A" && active !== "break" && active !== "B" && active !== "done") return null;
  return {
    mode: "sectioned",
    activeSection: active,
    sectionAExpiresAt: row.sectionAExpiresAt ? String(row.sectionAExpiresAt) : null,
    sectionBExpiresAt: row.sectionBExpiresAt ? String(row.sectionBExpiresAt) : null,
    sectionAClosedAt: row.sectionAClosedAt ? String(row.sectionAClosedAt) : null,
    sectionBClosedAt: row.sectionBClosedAt ? String(row.sectionBClosedAt) : null,
    sectionADurationMinutes: numberOrNull(row.sectionADurationMinutes),
    sectionBDurationMinutes: numberOrNull(row.sectionBDurationMinutes),
    followOnPaperId: row.followOnPaperId ? String(row.followOnPaperId) : null,
    pairedFromAttemptId: row.pairedFromAttemptId ? String(row.pairedFromAttemptId) : null,
  };
}

function parseTheoryReview(raw: unknown): PastPaperTheoryReviewItem[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  return raw.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    return [{
      attemptQuestionId: String(row.attemptQuestionId ?? ""),
      displayOrder: Number(row.displayOrder) || 0,
      question: (row.question && typeof row.question === "object"
        ? row.question
        : {}) as Record<string, unknown>,
      responses: parseResponses(row.responses),
      contentChanged: row.contentChanged === true,
      itemType: "theory" as const,
      markingStatus: row.markingStatus === "marked" ? "marked" as const : "awaiting" as const,
    }];
  });
}

export function parseSelectionConfig(value: unknown): TheoryPastPaperSession["paper"]["questionSelectionConfig"] {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    count: numberOrNull(row.count),
    additionalCount: numberOrNull(row.additionalCount),
    questionCount: numberOrNull(row.questionCount),
    requiredQuestionIds: Array.isArray(row.requiredQuestionIds) ? row.requiredQuestionIds.map(String) : [],
    groups: parseTheoryChoiceGroups(row.groups),
  };
}

function parseTheoryPastPaper(raw: Record<string, unknown>): TheoryPastPaperSession {
  const paper = raw.paper as Record<string, unknown>;
  const questions = Array.isArray(raw.questions) ? raw.questions : [];
  const counts = raw.counts as Record<string, unknown> | null;
  return {
    attemptId: String(raw.attemptId),
    subjectId: String(raw.subjectId),
    mode: "practice",
    learningMode: "past_paper",
    delivery: "theory",
    status: raw.status as TheoryPastPaperSession["status"],
    startedAt: String(raw.startedAt),
    expiresAt: raw.expiresAt ? String(raw.expiresAt) : null,
    serverNow: raw.serverNow ? String(raw.serverNow) : null,
    submittedAt: raw.submittedAt ? String(raw.submittedAt) : null,
    paper: {
      paperId: String(paper.paperId),
      title: paper.title ? String(paper.title) : null,
      year: Number(paper.year),
      paperType: "theory",
      durationMinutes: Number(paper.durationMinutes),
      instructions: paper.instructions ? String(paper.instructions) : null,
      questionCount: Number(paper.questionCount),
      questionSelectionRule: paper.questionSelectionRule ? String(paper.questionSelectionRule) : null,
      questionSelectionConfig: parseSelectionConfig(paper.questionSelectionConfig),
      expectedQuestionCount: numberOrNull(paper.expectedQuestionCount),
    },
    objectiveScore: null,
    maximumScore: null,
    percentage: null,
    questions: questions.map((item) => {
      const row = item as Record<string, unknown>;
      const question = (row.question ?? {}) as Record<string, unknown>;
      const parsed: TheoryPastPaperQuestion = {
        attemptQuestionId: String(row.attemptQuestionId),
        displayOrder: Number(row.displayOrder) || 0,
        flagged: row.flagged === true,
        included: row.included !== false,
        required: row.required === true,
        responses: parseResponses(row.responses),
        result: parseQuestionResult(row.assessment),
        question: {
          questionId: String(question.questionId ?? ""),
          version: Number(question.version) || 1,
          questionType: "theory",
          questionText: String(question.questionText ?? ""),
          sourceNumber: numberOrNull(question.sourceNumber),
          marks: numberOrNull(question.marks),
          nodes: parseNodes(question.nodes),
        },
      };
      return parsed;
    }),
    counts: {
      answered: Number(counts?.answered) || 0,
      unanswered: Number(counts?.unanswered) || 0,
    },
    assessment: parseTheoryAssessmentResult(raw.assessment),
    section: parseSectionState(raw.section),
  };
}

export function parsePastPaperSession(raw: unknown): AnyPastPaperSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  if (row.learningMode !== "past_paper" || !row.paper || typeof row.paper !== "object") throw new Error("INCOMPATIBLE_PAST_PAPER");
  const paper = row.paper as Record<string, unknown>;
  const setup = row.practiceSetup as Record<string, unknown> | null;
  if (paper.paperType === "theory" || setup?.questionType === "theory") return parseTheoryPastPaper(row);
  const base = parsePracticeSession(raw);
  const session: PastPaperSession = {
    ...base,
    mode: "practice",
    learningMode: "past_paper",
    delivery: "objective",
    expiresAt: row.expiresAt ? String(row.expiresAt) : null,
    serverNow: row.serverNow ? String(row.serverNow) : null,
    paper: {
      paperId: String(paper.paperId), title: paper.title ? String(paper.title) : null,
      year: Number(paper.year), paperType: String(paper.paperType), durationMinutes: Number(paper.durationMinutes),
      instructions: paper.instructions ? String(paper.instructions) : null, questionCount: Number(paper.questionCount),
    },
    questions: base.questions.map((item, index) => {
      const rawItem = (Array.isArray(row.questions) ? row.questions[index] : {}) as Record<string, unknown>;
      const rawQuestion = (rawItem.question ?? {}) as Record<string, unknown>;
      const isTheoryItem = rawQuestion.questionType === "theory";
      return {
        ...item,
        flagged: Boolean(rawItem.flagged),
        ...(isTheoryItem
          ? {
              itemType: "theory" as const,
              theoryNodes: parseNodes(rawQuestion.nodes),
              theoryMarks: numberOrNull(rawQuestion.marks),
              responses: parseResponses(rawItem.responses),
            }
          : { itemType: "objective" as const }),
      };
    }),
    theoryReview: parseTheoryReview(row.theoryReview),
    section: parseSectionState(row.section),
  };
  return session;
}

export function remainingPastPaperMs(expiresAt: string | null, serverNow: string | null, elapsedMs: number) {
  if (!expiresAt || !serverNow) return null;
  return Math.max(0, Date.parse(expiresAt) - Date.parse(serverNow) - Math.max(0, elapsedMs));
}

export { isTheoryPastPaper };
