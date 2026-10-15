/** Validates raw model output against the server's grading plan. Pure. Never trusts the model. */

import { z } from "zod";

import type { GradingPlan, GradingTarget } from "./grading-input.ts";
import type { PointResult, ReviewReason, TheoryAssessmentResult } from "./types.ts";

type AssessPlan = Extract<GradingPlan, { kind: "assess" }>;
type BlankPlan = Extract<GradingPlan, { kind: "blank" }>;

export type ConfidencePolicy = { suggestMinimum: number };

export type EvaluationError = "malformed_output" | "invalid_result";

const modelOutput = z.object({
  decision: z.enum(["suggested", "needs_manual_review"]),
  confidence: z.number().finite().min(0).max(1),
  points: z
    .array(z.object({
      pointId: z.string().min(1).max(20),
      awarded: z.number().finite(),
      evidence: z.string().max(1000).nullable().optional(),
    }))
    .max(200),
  reason: z.string().max(4000),
});

const round2 = (value: number) => Math.round(value * 100) / 100;

function cleanText(value: string, limit: number) {
  const cleaned = value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, "").trim();
  return cleaned.length > limit ? `${cleaned.slice(0, limit)}…` : cleaned;
}

function normalise(value: string) {
  return value
    .toLowerCase()
    .replace(/[\u2018\u2019\u201A\u201B]/g, "'")
    .replace(/[\u201C\u201D\u201E\u201F]/g, '"')
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Evidence must be copied from the student's answer. Ellipses may join quoted fragments. */
export function evidenceFound(evidence: string | null | undefined, answer: string) {
  if (!evidence) return false;
  const haystack = normalise(answer);
  const fragments = evidence.split(/\.{3}|…/).map(normalise).filter(Boolean);
  const quoted = fragments.reduce((sum, fragment) => sum + fragment.length, 0);
  return fragments.length > 0 && quoted >= Math.min(8, haystack.length) && fragments.every((fragment) => haystack.includes(fragment));
}

function extractJson(content: string): unknown {
  const trimmed = content.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

export type ConfidenceBand = "high" | "medium" | "low";

export function confidenceBand(confidence: number, policy: ConfidencePolicy): ConfidenceBand {
  if (confidence >= policy.suggestMinimum) return "high";
  return confidence >= Math.min(0.5, policy.suggestMinimum) ? "medium" : "low";
}

function totals(targets: GradingTarget[], awarded: Map<string, number>) {
  const suggestedMarks: Record<string, number> = {};
  for (const target of targets) {
    const sum = target.points.reduce((total, point) => total + (awarded.get(point.ref) ?? 0), 0);
    suggestedMarks[target.key] = round2(Math.min(sum, target.maximum));
  }
  return suggestedMarks;
}

type Identity = { provider: string; model: string };

export function evaluateModelOutput(
  content: string,
  plan: AssessPlan,
  policy: ConfidencePolicy,
  identity: Identity,
): { ok: true; result: TheoryAssessmentResult } | { ok: false; error: EvaluationError } {
  const parsed = modelOutput.safeParse(extractJson(content));
  if (!parsed.success) return { ok: false, error: "malformed_output" };
  const output = parsed.data;

  const points = plan.targets.flatMap((target) => target.points.map((point) => ({ point, target })));
  const byRef = new Map(points.map((entry) => [entry.point.ref, entry]));
  const seen = new Set<string>();
  for (const item of output.points) {
    if (!byRef.has(item.pointId) || seen.has(item.pointId)) return { ok: false, error: "malformed_output" };
    seen.add(item.pointId);
  }
  if (seen.size !== byRef.size) return { ok: false, error: "malformed_output" };

  const reasons = new Set<ReviewReason>(plan.reasons);
  const awarded = new Map<string, number>();
  const evidence = new Map<string, string | null>();
  for (const item of output.points) {
    const { point, target } = byRef.get(item.pointId)!;
    if (item.awarded < 0 || item.awarded > point.marks + 1e-9) return { ok: false, error: "invalid_result" };
    const value = target.answer ? round2(Math.min(item.awarded, point.marks)) : 0;
    const quote = item.evidence ? cleanText(item.evidence, 300) : null;
    if (value > 0 && !evidenceFound(quote, target.answer)) reasons.add("evidence_not_found");
    awarded.set(point.ref, value);
    evidence.set(point.ref, value > 0 ? quote : null);
  }

  const confidence = round2(output.confidence);
  if (output.decision === "needs_manual_review") reasons.add("model_requested_review");
  if (confidence < policy.suggestMinimum) reasons.add("low_confidence");

  const suggestedMarks = totals(plan.targets, awarded);
  const results: PointResult[] = points.map(({ point, target }) => ({
    pointId: point.id,
    text: point.text,
    marks: point.marks,
    awarded: awarded.get(point.ref) ?? 0,
    evidence: evidence.get(point.ref) ?? null,
    targetKey: target.key,
  }));

  return {
    ok: true,
    result: {
      suggestedMark: round2(Object.values(suggestedMarks).reduce((sum, value) => sum + value, 0)),
      maximumMark: plan.maximum,
      suggestedMarks,
      confidence,
      decision: reasons.size === 0 ? "suggested" : "needs_manual_review",
      satisfiedPoints: results.filter((point) => point.awarded > 0),
      missingPoints: results.filter((point) => point.awarded === 0),
      reason: cleanText(output.reason, 800),
      reviewReasons: [...reasons],
      provider: identity.provider,
      model: identity.model,
    },
  };
}

/** No answer at all: zero marks without calling a provider. */
export function blankResult(plan: BlankPlan, identity: Identity): TheoryAssessmentResult {
  const missing = plan.targets.flatMap((target) => target.points.map((point) => ({
    pointId: point.id,
    text: point.text,
    marks: point.marks,
    awarded: 0,
    evidence: null,
    targetKey: target.key,
  })));
  return {
    suggestedMark: 0,
    maximumMark: plan.maximum,
    suggestedMarks: Object.fromEntries(plan.targets.map((target) => [target.key, 0])),
    confidence: 1,
    decision: "suggested",
    satisfiedPoints: [],
    missingPoints: missing,
    reason: "",
    reviewReasons: [],
    provider: identity.provider,
    model: identity.model,
  };
}
