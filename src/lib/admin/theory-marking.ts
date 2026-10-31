/** Manual theory marking: filters, payload parsing and mark checks. Pure — safe for client and server. */

import { parseNodes } from "../student/past-papers/parse.ts";
import type { TheoryAnswerNode } from "../student/past-papers/types.ts";

export const THEORY_MARKING_STATUSES = ["awaiting", "in_progress", "marked"] as const;
export type TheoryMarkingStatus = (typeof THEORY_MARKING_STATUSES)[number];
export const THEORY_MARKING_PAGE_SIZE = 20;
export const THEORY_COMMENT_MAX = 1000;
const MAX_PAGE = 5000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type TheoryMarkingFilters = {
  subject: string;
  paper: string;
  status: TheoryMarkingStatus | "";
  page: number;
};

export function parseTheoryMarkingFilters(params: Record<string, string | string[] | undefined>): TheoryMarkingFilters {
  const one = (key: string) => {
    const value = params[key];
    return (Array.isArray(value) ? value[0] : value)?.trim() ?? "";
  };
  const status = one("status");
  const page = /^\d{1,6}$/.test(one("page")) ? Number(one("page")) : 1;
  return {
    subject: UUID.test(one("subject")) ? one("subject").toLowerCase() : "",
    paper: UUID.test(one("paper")) ? one("paper").toLowerCase() : "",
    status: (THEORY_MARKING_STATUSES as readonly string[]).includes(status) ? (status as TheoryMarkingStatus) : "",
    page: Math.min(Math.max(page, 1), MAX_PAGE),
  };
}

/** Page 1 is omitted so filter links stay canonical. */
export function theoryMarkingQuery(filters: TheoryMarkingFilters, page = filters.page) {
  const params = new URLSearchParams();
  if (filters.subject) params.set("subject", filters.subject);
  if (filters.paper) params.set("paper", filters.paper);
  if (filters.status) params.set("status", filters.status);
  if (page > 1) params.set("page", String(page));
  const query = params.toString();
  return query ? `?${query}` : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function count(value: unknown) {
  return Math.max(0, Math.trunc(num(value) ?? 0));
}

function status(value: unknown): TheoryMarkingStatus {
  return value === "marked" || value === "in_progress" ? value : "awaiting";
}

export type TheoryQueueItem = {
  attemptId: string;
  studentName: string;
  subjectName: string;
  paperTitle: string | null;
  paperYear: number | null;
  autoSubmitted: boolean;
  submittedAt: string | null;
  selected: number;
  answered: number;
  unanswered: number;
  markingStatus: TheoryMarkingStatus;
  awardedTotal: number | null;
  maximumTotal: number | null;
  percentage: number | null;
};

export type TheoryQueue = {
  total: number;
  page: number;
  pageCount: number;
  limit: number;
  counts: Record<TheoryMarkingStatus, number>;
  subjects: { id: string; name: string }[];
  papers: { id: string; subjectId: string; title: string | null; year: number | null }[];
  items: TheoryQueueItem[];
};

export function parseTheoryQueue(raw: unknown, page: number): TheoryQueue | null {
  const row = record(raw);
  if (!row || !Array.isArray(row.items)) return null;
  const limit = count(row.limit) || THEORY_MARKING_PAGE_SIZE;
  const total = count(row.total);
  const counts = record(row.counts);
  return {
    total,
    page,
    limit,
    pageCount: Math.max(1, Math.ceil(total / limit)),
    counts: { awaiting: count(counts?.awaiting), in_progress: count(counts?.inProgress), marked: count(counts?.marked) },
    subjects: (Array.isArray(row.subjects) ? row.subjects : []).flatMap((value) => {
      const item = record(value);
      return item && typeof item.id === "string" ? [{ id: item.id, name: text(item.name) ?? "—" }] : [];
    }),
    papers: (Array.isArray(row.papers) ? row.papers : []).flatMap((value) => {
      const item = record(value);
      return item && typeof item.id === "string"
        ? [{ id: item.id, subjectId: typeof item.subjectId === "string" ? item.subjectId : "", title: text(item.title), year: num(item.year) }]
        : [];
    }),
    items: row.items.flatMap((value) => {
      const item = record(value);
      if (!item || typeof item.attemptId !== "string") return [];
      return [{
        attemptId: item.attemptId,
        studentName: text(item.studentName) ?? "—",
        subjectName: text(item.subjectName) ?? "—",
        paperTitle: text(item.paperTitle),
        paperYear: num(item.paperYear),
        autoSubmitted: item.attemptStatus === "auto_submitted",
        submittedAt: text(item.submittedAt),
        selected: count(item.selected),
        answered: count(item.answered),
        unanswered: count(item.unanswered),
        markingStatus: status(item.markingStatus),
        awardedTotal: num(item.awardedTotal),
        maximumTotal: num(item.maximumTotal),
        percentage: num(item.percentage),
      }];
    }),
  };
}

export type MarkScheme = {
  mode: "parts" | "whole" | "unconfigured" | "conflict";
  maximum: number | null;
  questionMaximum: number | null;
  targets: { key: string; label: string | null; maximum: number }[];
};

export type GuidePoint = { pointText: string; marks: number | null; partLabel: string | null };

export type MarkingQuestion = {
  attemptQuestionId: string;
  sourceNumber: number | null;
  questionText: string;
  nodes: TheoryAnswerNode[];
  responses: Record<string, string>;
  scheme: MarkScheme;
  marks: Record<string, number>;
  comment: string;
  contentChanged: boolean;
  guide: GuidePoint[];
};

export type AssessmentIssue = { code: string; attemptQuestionId: string | null };

export type TheoryAssessmentDetail = {
  attemptId: string;
  autoSubmitted: boolean;
  submittedAt: string | null;
  timeUsedSeconds: number | null;
  studentName: string;
  subjectName: string;
  paper: {
    title: string | null;
    year: number | null;
    durationMinutes: number | null;
    rule: string | null;
    count: number | null;
    additionalCount: number | null;
    requiredCount: number;
  };
  selected: number;
  answered: number;
  unanswered: number;
  /** Required paper-structure maximum (e.g. 1+3×10 → 40). Null when the rule cannot be resolved. */
  structureMaximum: number | null;
  assessment: {
    status: TheoryMarkingStatus;
    revision: number;
    awardedTotal: number | null;
    maximumTotal: number | null;
    percentage: number | null;
    assessedAt: string | null;
    assessedByName: string | null;
    updatedAt: string | null;
    updatedByName: string | null;
  };
  issues: AssessmentIssue[];
  questions: MarkingQuestion[];
};

export function parseScheme(raw: unknown): MarkScheme {
  const row = record(raw);
  const mode = row?.mode === "parts" || row?.mode === "whole" || row?.mode === "conflict" ? row.mode : "unconfigured";
  const targets = (Array.isArray(row?.targets) ? row.targets : []).flatMap((value) => {
    const item = record(value);
    const maximum = num(item?.maximum);
    return item && maximum !== null && maximum > 0
      ? [{ key: typeof item.key === "string" ? item.key : "", label: text(item.label), maximum }]
      : [];
  });
  return { mode, maximum: num(row?.maximum), questionMaximum: num(row?.questionMaximum), targets: mode === "unconfigured" ? [] : targets };
}

function parseMarks(raw: unknown): Record<string, number> {
  const row = record(raw);
  if (!row) return {};
  return Object.fromEntries(Object.entries(row).flatMap(([key, value]) => {
    const parsed = num(value);
    return parsed === null ? [] : [[key, parsed]];
  }));
}

export function parseTheoryAssessment(raw: unknown): TheoryAssessmentDetail | null {
  const row = record(raw);
  if (!row || typeof row.attemptId !== "string" || !Array.isArray(row.questions)) return null;
  const paper = record(row.paper);
  const config = record(paper?.questionSelectionConfig);
  const assessment = record(row.assessment);
  const counts = record(row.resultCounts);
  return {
    attemptId: row.attemptId,
    autoSubmitted: row.attemptStatus === "auto_submitted",
    submittedAt: text(row.submittedAt),
    timeUsedSeconds: num(row.timeUsedSeconds),
    studentName: text(record(row.student)?.name) ?? "—",
    subjectName: text(record(row.subject)?.name) ?? "—",
    paper: {
      title: text(paper?.title),
      year: num(paper?.year),
      durationMinutes: num(paper?.durationMinutes),
      rule: text(paper?.questionSelectionRule),
      count: num(config?.count),
      additionalCount: num(config?.additionalCount),
      requiredCount: Array.isArray(config?.requiredQuestionIds) ? config.requiredQuestionIds.length : 0,
    },
    selected: count(row.selected),
    answered: count(counts?.answered),
    unanswered: count(counts?.unanswered),
    structureMaximum: num(row.structureMaximum),
    assessment: {
      status: status(assessment?.status),
      revision: count(assessment?.revision),
      awardedTotal: num(assessment?.awardedTotal),
      maximumTotal: num(assessment?.maximumTotal),
      percentage: num(assessment?.percentage),
      assessedAt: text(assessment?.assessedAt),
      assessedByName: text(assessment?.assessedByName),
      updatedAt: text(assessment?.updatedAt),
      updatedByName: text(assessment?.updatedByName),
    },
    issues: parseIssues(row.issues),
    questions: row.questions.flatMap((value) => {
      const item = record(value);
      if (!item || typeof item.attemptQuestionId !== "string") return [];
      const question = record(item.question) ?? {};
      const responses = record(item.responses) ?? {};
      return [{
        attemptQuestionId: item.attemptQuestionId,
        sourceNumber: num(question.sourceNumber),
        questionText: typeof question.questionText === "string" ? question.questionText : "",
        nodes: parseNodes(question.nodes),
        responses: Object.fromEntries(Object.entries(responses).map(([key, response]) => [key, String(record(response)?.text ?? "")])),
        scheme: parseScheme(item.scheme),
        marks: parseMarks(item.marks),
        comment: typeof item.comment === "string" ? item.comment : "",
        contentChanged: item.contentChanged === true,
        guide: (Array.isArray(item.guide) ? item.guide : []).flatMap((point) => {
          const entry = record(point);
          return entry && text(entry.pointText) ? [{ pointText: String(entry.pointText), marks: num(entry.marks), partLabel: text(entry.partLabel) }] : [];
        }),
      }];
    }),
  };
}

export function parseIssues(raw: unknown): AssessmentIssue[] {
  let value = raw;
  if (typeof raw === "string") {
    try {
      value = JSON.parse(raw);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = record(item);
    return row && typeof row.code === "string"
      ? [{ code: row.code, attemptQuestionId: typeof row.attemptQuestionId === "string" ? row.attemptQuestionId : null }]
      : [];
  });
}

export type MarkInputResult = { ok: true; value: number | null } | { ok: false; error: "invalid" | "negative" | "above" };

/** Empty input clears a mark. Accepts up to two decimal places. */
export function parseMarkInput(input: string, maximum: number): MarkInputResult {
  const value = input.trim().replace(",", ".");
  if (!value) return { ok: true, value: null };
  if (!/^-?\d+(\.\d{1,2})?$/.test(value)) return { ok: false, error: "invalid" };
  const parsed = Number(value);
  if (parsed < 0) return { ok: false, error: "negative" };
  if (parsed > maximum) return { ok: false, error: "above" };
  return { ok: true, value: parsed };
}

export function questionReviewed(scheme: MarkScheme, marks: Record<string, number>) {
  return scheme.mode !== "unconfigured" && scheme.targets.length > 0 && scheme.targets.every((target) => marks[target.key] !== undefined);
}

export function questionAwarded(scheme: MarkScheme, marks: Record<string, number>) {
  return scheme.targets.reduce((sum, target) => sum + (marks[target.key] ?? 0), 0);
}

/** Running totals. Prefer the paper-structure maximum when the payload provides one. */
export function assessmentTotals(
  questions: Pick<MarkingQuestion, "attemptQuestionId" | "scheme">[],
  marks: Record<string, Record<string, number>>,
  structureMaximum: number | null = null,
) {
  let awarded = 0;
  let selectedMaximum = 0;
  let reviewed = 0;
  let blocked = 0;
  for (const question of questions) {
    const current = marks[question.attemptQuestionId] ?? {};
    awarded += questionAwarded(question.scheme, current);
    selectedMaximum += question.scheme.mode === "unconfigured" ? 0 : question.scheme.maximum ?? 0;
    if (questionReviewed(question.scheme, current)) reviewed += 1;
    if (question.scheme.mode === "unconfigured" || question.scheme.mode === "conflict") blocked += 1;
  }
  const round = (value: number) => Math.round(value * 100) / 100;
  const maximum = structureMaximum != null && structureMaximum > 0 ? structureMaximum : selectedMaximum;
  return {
    awarded: round(awarded),
    maximum: round(maximum),
    reviewed,
    total: questions.length,
    blocked,
    percentage: maximum > 0 ? Math.round((awarded / maximum) * 10000) / 100 : null,
  };
}

export type TheoryMarkingError =
  | "forbidden"
  | "not_found"
  | "conflict"
  | "finalised"
  | "above"
  | "negative"
  | "invalid"
  | "not_configured"
  | "incomplete"
  | "comment"
  | "unknown";

export function mapTheoryMarkingError(message: string | null | undefined): TheoryMarkingError {
  const value = message ?? "";
  if (value.includes("ASSESSMENT_FORBIDDEN")) return "forbidden";
  if (value.includes("ASSESSMENT_NOT_FOUND")) return "not_found";
  if (value.includes("ASSESSMENT_CONFLICT")) return "conflict";
  if (value.includes("ASSESSMENT_FINALISED")) return "finalised";
  if (value.includes("ASSESSMENT_MARK_ABOVE_MAXIMUM")) return "above";
  if (value.includes("ASSESSMENT_MARK_NEGATIVE")) return "negative";
  if (value.includes("ASSESSMENT_MARKS_NOT_CONFIGURED")) return "not_configured";
  if (value.includes("ASSESSMENT_INCOMPLETE")) return "incomplete";
  if (value.includes("ASSESSMENT_COMMENT_TOO_LONG")) return "comment";
  if (value.includes("ASSESSMENT_MARK_INVALID") || value.includes("ASSESSMENT_QUESTION_INVALID")) return "invalid";
  return "unknown";
}
