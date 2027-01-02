/** Mark allocations on theory papers: parsing for the review screen. Pure. */

import type { AllocationNode, AllocationTarget } from "../ai/theory-assessment/allocation-suggest.ts";

export type AllocationRecord = { source: string; basis: string | null; maximum: number; targets: AllocationTarget[]; rationale: string | null };
export type AllocationState = "recorded" | "approved" | "conflict" | "total_only" | "missing";
export type AllocationQuestionState = {
  questionId: string;
  revision: string;
  number: number | null;
  text: string;
  state: AllocationState;
  recordedMaximum: number | null;
  nodes: AllocationNode[];
  active: AllocationRecord | null;
  proposed: AllocationRecord | null;
  estimate: AllocationRecord | null;
};
export type AllocationPaper = {
  paperId: string;
  subject: string;
  examination: string | null;
  year: number | null;
  session: string | null;
  questions: AllocationQuestionState[];
};
export type AllocationPaperSummary = {
  paperId: string;
  subject: string;
  year: number | null;
  session: string | null;
  title: string | null;
  status: string;
  questions: number;
  needsMarks: number;
  totalOnly: number;
  proposed: number;
  approved: number;
};

type Row = Record<string, unknown>;
const row = (value: unknown): Row => (value && typeof value === "object" && !Array.isArray(value) ? value as Row : {});
const rows = (value: unknown) => (Array.isArray(value) ? value.map(row) : []);
const text = (value: unknown) => (typeof value === "string" && value.trim() ? value : null);
const amount = (value: unknown) => (value === null || value === undefined || value === "" || !Number.isFinite(Number(value)) ? null : Number(value));

function allocation(raw: unknown): AllocationRecord | null {
  const item = row(raw);
  const maximum = amount(item.maximum);
  if (maximum === null) return null;
  return {
    source: text(item.source) ?? "estimated",
    basis: text(item.basis),
    maximum,
    targets: rows(item.targets).map((target) => ({ key: String(target.key ?? ""), label: text(target.label), maximum: amount(target.maximum) ?? 0 })),
    rationale: text(item.rationale),
  };
}

const STATES: readonly string[] = ["recorded", "approved", "conflict", "total_only", "missing"];

export function parseAllocationPaper(raw: unknown): AllocationPaper | null {
  const body = row(raw);
  if (typeof body.paperId !== "string") return null;
  return {
    paperId: body.paperId,
    subject: text(body.subject) ?? "—",
    examination: text(body.examination),
    year: amount(body.year),
    session: text(body.session),
    questions: rows(body.questions).flatMap((item) => typeof item.questionId === "string" && typeof item.revision === "string" ? [{
      questionId: item.questionId,
      revision: item.revision,
      number: amount(item.number),
      text: text(item.text) ?? "",
      state: (STATES.includes(String(item.state)) ? item.state : "missing") as AllocationState,
      recordedMaximum: amount(item.recordedMaximum),
      nodes: rows(item.nodes).map((node) => ({ key: String(node.key ?? ""), label: text(node.label), prompt: text(node.prompt), marks: amount(node.marks) })),
      active: allocation(item.active),
      proposed: allocation(item.proposed),
      estimate: allocation(item.estimate),
    }] : []),
  };
}

export function parseAllocationOverview(raw: unknown): AllocationPaperSummary[] {
  return rows(raw).flatMap((item) => typeof item.paperId === "string" ? [{
    paperId: item.paperId,
    subject: text(item.subject) ?? "—",
    year: amount(item.year),
    session: text(item.session),
    title: text(item.title),
    status: text(item.status) ?? "draft",
    questions: amount(item.questions) ?? 0,
    needsMarks: amount(item.needsMarks) ?? 0,
    totalOnly: amount(item.totalOnly) ?? 0,
    proposed: amount(item.proposed) ?? 0,
    approved: amount(item.approved) ?? 0,
  }] : []);
}

/** The marks shown for review: a suggestion first, then what is in use, then the automatic estimate. */
export function allocationDraft(question: AllocationQuestionState): AllocationRecord | null {
  return question.proposed ?? question.active ?? question.estimate;
}
