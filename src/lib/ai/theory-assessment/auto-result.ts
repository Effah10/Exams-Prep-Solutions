import { looksLikeInstructions } from "./grading-input.ts";
import type { AutoGuide } from "./auto-guide.ts";

export type AutoMarkResult = {
  criteria: Array<{ id: string; awarded: number }>;
  nodeMarks: Record<string, number>;
  awardedTotal: number;
  maximumTotal: number;
  feedback: string | null;
};

function finiteNumber(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/** Drops feedback that repeats an approved criterion. The guide stays on the server. */
export function studentFacingFeedback(summary: unknown, criteria: Array<{ text: string }>) {
  if (typeof summary !== "string") return null;
  const text = summary.trim();
  if (text.length < 1 || text.length > 1000) return null;
  const leaked = criteria.some((item) => item.text.trim().length >= 20 && text.includes(item.text.trim()));
  return leaked ? null : text;
}

/**
 * Checks a model payload against the frozen guide. Invalid numbers and unknown
 * criteria are rejected. Totals are computed here and nothing is clamped.
 */
export function validateAutoOutput(
  guide: AutoGuide,
  output: unknown,
): { ok: true; result: AutoMarkResult } | { ok: false; reason: "invalid_output" | "needs_review" } {
  if (guide.markingMode === "reference") return validateReferenceAutoOutput(guide, output);
  const body = output && typeof output === "object" ? output as Record<string, unknown> : null;
  const rows = body && Array.isArray(body.criteria) ? body.criteria : null;
  if (!body || !rows) return { ok: false, reason: "invalid_output" };
  const seen = new Set<string>();
  const awards = new Map<string, number>();
  for (const row of rows) {
    if (!row || typeof row !== "object") return { ok: false, reason: "invalid_output" };
    const item = row as Record<string, unknown>;
    const id = item.id;
    const awarded = finiteNumber(item.awarded);
    if (typeof id !== "string" || !guide.criteria.some((criterion) => criterion.id === id)) return { ok: false, reason: "invalid_output" };
    if (seen.has(id) || awarded === null) return { ok: false, reason: "invalid_output" };
    const criterion = guide.criteria.find((entry) => entry.id === id);
    if (!criterion || awarded < 0 || awarded > criterion.marks) return { ok: false, reason: "invalid_output" };
    seen.add(id);
    awards.set(id, awarded);
  }
  if (seen.size !== guide.criteria.length) return { ok: false, reason: "invalid_output" };
  const nodeMarks: Record<string, number> = {};
  let awardedTotal = 0;
  for (const criterion of guide.criteria) {
    const awarded = awards.get(criterion.id) ?? 0;
    awardedTotal += awarded;
    nodeMarks[criterion.partKey] = (nodeMarks[criterion.partKey] ?? 0) + awarded;
  }
  const stated = finiteNumber(body.total);
  if (stated !== null && stated !== awardedTotal) return { ok: false, reason: "invalid_output" };
  if (awardedTotal < 0 || awardedTotal > guide.maximum) return { ok: false, reason: "invalid_output" };
  return {
    ok: true,
    result: {
      criteria: guide.criteria.map((criterion) => ({ id: criterion.id, awarded: awards.get(criterion.id) ?? 0 })),
      nodeMarks,
      awardedTotal,
      maximumTotal: guide.maximum,
      feedback: studentFacingFeedback(body.summary, guide.criteria),
    },
  };
}

/**
 * Reference mode: whole-question mark only. Empty criteria. No invented criterion ids.
 * Accepts awardedTotal + maximumTotal (+ optional summary/decision).
 */
export function validateReferenceAutoOutput(
  guide: AutoGuide,
  output: unknown,
): { ok: true; result: AutoMarkResult } | { ok: false; reason: "invalid_output" | "needs_review" } {
  if (guide.markingMode !== "reference") return { ok: false, reason: "invalid_output" };
  const body = output && typeof output === "object" ? (output as Record<string, unknown>) : null;
  if (!body) return { ok: false, reason: "invalid_output" };
  if (body.decision === "needs_review") return { ok: false, reason: "needs_review" };
  if (Array.isArray(body.criteria) && body.criteria.length > 0) return { ok: false, reason: "invalid_output" };
  const awardedTotal = finiteNumber(body.awardedTotal);
  const maximumTotal = finiteNumber(body.maximumTotal);
  if (awardedTotal === null || maximumTotal === null) return { ok: false, reason: "invalid_output" };
  if (maximumTotal !== guide.maximum) return { ok: false, reason: "invalid_output" };
  if (awardedTotal < 0 || awardedTotal > guide.maximum) return { ok: false, reason: "invalid_output" };
  if (body.nodeMarks !== undefined) {
    if (!body.nodeMarks || typeof body.nodeMarks !== "object" || Array.isArray(body.nodeMarks)) return { ok: false, reason: "invalid_output" };
    const nodes = body.nodeMarks as Record<string, unknown>;
    const keys = Object.keys(nodes);
    if (keys.length !== 1 || keys[0] !== "") return { ok: false, reason: "invalid_output" };
    if (finiteNumber(nodes[""]) !== awardedTotal) return { ok: false, reason: "invalid_output" };
  }
  const summary = typeof body.summary === "string" ? body.summary : typeof body.feedback === "string" ? body.feedback : null;
  return {
    ok: true,
    result: {
      criteria: [],
      nodeMarks: { "": awardedTotal },
      awardedTotal,
      maximumTotal: guide.maximum,
      feedback: studentFacingFeedback(summary, guide.referenceAnswer ? [{ text: guide.referenceAnswer }] : []),
    },
  };
}

export function blankAutoResult(guide: AutoGuide): AutoMarkResult {
  if (guide.markingMode === "reference") {
    return {
      criteria: [],
      nodeMarks: { "": 0 },
      awardedTotal: 0,
      maximumTotal: guide.maximum,
      feedback: null,
    };
  }
  const nodeMarks: Record<string, number> = {};
  for (const criterion of guide.criteria) nodeMarks[criterion.partKey] = 0;
  return {
    criteria: guide.criteria.map((criterion) => ({ id: criterion.id, awarded: 0 })),
    nodeMarks,
    awardedTotal: 0,
    maximumTotal: guide.maximum,
    feedback: null,
  };
}

export function answerText(responses: Record<string, { text?: string } | string>) {
  return Object.values(responses)
    .map((value) => (typeof value === "string" ? value : value?.text ?? ""))
    .join("\n")
    .trim();
}

export function answerNeedsReview(text: string) {
  return looksLikeInstructions(text) ? "possible_instructions" : null;
}
