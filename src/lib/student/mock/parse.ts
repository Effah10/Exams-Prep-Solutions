import {
  parseNodes,
  parseTheoryAssessmentResult,
} from "../past-papers/parse.ts";
import type { TheoryPastPaperQuestion, TheoryPastPaperSession, TheoryResponseMap } from "../past-papers/types.ts";
import { parsePracticeSession } from "../practice/rpc-parse.ts";
import type { MockSession } from "./types.ts";

function numberOrNull(value: unknown) {
  if (value == null || value === "") return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseResponses(raw: unknown): TheoryResponseMap {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).flatMap(([key, value]) => {
      if (!value || typeof value !== "object") return [];
      const row = value as Record<string, unknown>;
      return [[key, { text: String(row.text ?? ""), revision: Number(row.revision) || 0 }]];
    }),
  );
}

function parseMarkMap(raw: unknown): Record<string, number> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).flatMap(([key, value]) => {
      const parsed = numberOrNull(value);
      return parsed === null ? [] : [[key, parsed]];
    }),
  );
}

function parseQuestionResult(raw: unknown): TheoryPastPaperQuestion["result"] {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Record<string, unknown>;
  const awarded = numberOrNull(row.awarded);
  const maximum = numberOrNull(row.maximum);
  const comment = typeof row.comment === "string" && row.comment.trim() ? row.comment : null;
  const marks = parseMarkMap(row.marks);
  if (awarded === null && maximum === null && !comment && Object.keys(marks).length === 0) return null;
  return { awarded, maximum, marks, comment };
}

function parseSelectionConfig(value: unknown): TheoryPastPaperSession["paper"]["questionSelectionConfig"] {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  return {
    count: numberOrNull(row.count),
    additionalCount: numberOrNull(row.additionalCount),
    questionCount: numberOrNull(row.questionCount),
    requiredQuestionIds: Array.isArray(row.requiredQuestionIds) ? row.requiredQuestionIds.map(String) : [],
  };
}

function isTheoryPayload(row: Record<string, unknown>) {
  const setup = row.practiceSetup as Record<string, unknown> | null;
  const paper = row.paper as Record<string, unknown> | null;
  return setup?.questionType === "theory" || paper?.paperType === "theory" || row.delivery === "theory";
}

export function parseTheoryMockSession(raw: unknown): TheoryPastPaperSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  if (row.learningMode !== "mock") throw new Error("INCOMPATIBLE_MOCK");
  if (!isTheoryPayload(row) || !row.paper || typeof row.paper !== "object") {
    throw new Error("INCOMPATIBLE_MOCK_THEORY");
  }
  const paper = row.paper as Record<string, unknown>;
  const questions = Array.isArray(row.questions) ? row.questions : [];
  const counts = row.counts as Record<string, unknown> | null;
  return {
    attemptId: String(row.attemptId),
    subjectId: String(row.subjectId),
    mode: "mock",
    learningMode: "mock",
    delivery: "theory",
    status: row.status as TheoryPastPaperSession["status"],
    startedAt: String(row.startedAt),
    expiresAt: row.expiresAt ? String(row.expiresAt) : null,
    serverNow: row.serverNow ? String(row.serverNow) : null,
    submittedAt: row.submittedAt ? String(row.submittedAt) : null,
    paper: {
      paperId: paper.paperId == null ? "" : String(paper.paperId),
      title: paper.title ? String(paper.title) : null,
      year: numberOrNull(paper.year) ?? 0,
      paperType: "theory",
      durationMinutes: Number(paper.durationMinutes) || 0,
      instructions: paper.instructions ? String(paper.instructions) : null,
      questionCount: Number(paper.questionCount) || questions.length,
      questionSelectionRule: paper.questionSelectionRule ? String(paper.questionSelectionRule) : null,
      questionSelectionConfig: parseSelectionConfig(paper.questionSelectionConfig),
      expectedQuestionCount: numberOrNull(paper.expectedQuestionCount),
    },
    objectiveScore: null,
    maximumScore: null,
    percentage: null,
    questions: questions.map((item) => {
      const questionRow = item as Record<string, unknown>;
      const question = (questionRow.question ?? {}) as Record<string, unknown>;
      const parsed: TheoryPastPaperQuestion = {
        attemptQuestionId: String(questionRow.attemptQuestionId),
        displayOrder: Number(questionRow.displayOrder) || 0,
        flagged: questionRow.flagged === true,
        included: questionRow.included !== false,
        required: questionRow.required === true,
        responses: parseResponses(questionRow.responses),
        result: parseQuestionResult(questionRow.assessment),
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
    assessment: parseTheoryAssessmentResult(row.assessment),
  };
}

export function parseMockSession(raw: unknown): MockSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  const base = parsePracticeSession(raw);
  if (row.learningMode !== "mock" || base.mode !== "mock") throw new Error("INCOMPATIBLE_MOCK");
  return {
    ...base,
    mode: "mock",
    delivery: "objective",
    expiresAt: row.expiresAt ? String(row.expiresAt) : null,
    serverNow: row.serverNow ? String(row.serverNow) : null,
  };
}

export type AnyMockSession = MockSession | TheoryPastPaperSession;

export function isTheoryMockSession(session: AnyMockSession): session is TheoryPastPaperSession {
  return session.delivery === "theory";
}

export function parseAnyMockSession(raw: unknown): AnyMockSession {
  const row = (raw ?? {}) as Record<string, unknown>;
  if (isTheoryPayload(row)) return parseTheoryMockSession(raw);
  return parseMockSession(raw);
}
