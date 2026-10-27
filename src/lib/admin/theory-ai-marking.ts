/** AI marking suggestions as the marking screen sees them. Pure — safe for client and server. */

export const THEORY_AI_REVIEW_REASONS = [
  "no_approved_guide",
  "guide_not_mapped",
  "guide_incomplete",
  "question_changed",
  "guide_changed_after_submission",
  "marks_not_configured",
  "marks_conflict",
  "possible_instructions",
  "evidence_not_found",
  "model_requested_review",
  "low_confidence",
] as const;
export type TheoryAiReviewReason = (typeof THEORY_AI_REVIEW_REASONS)[number];

export type TheoryAiPoint = { text: string; marks: number; awarded: number; evidence: string | null; targetKey: string };

export type TheoryAiRun = {
  id: string;
  attemptQuestionId: string;
  status: "pending" | "succeeded" | "failed";
  decision: "suggested" | "needs_manual_review" | null;
  providerCalled: boolean;
  provider: string;
  model: string;
  suggestedMarks: Record<string, number> | null;
  suggestedTotal: number | null;
  maximumTotal: number | null;
  confidence: number | null;
  satisfiedPoints: TheoryAiPoint[];
  missingPoints: TheoryAiPoint[];
  reason: string;
  reviewReasons: TheoryAiReviewReason[];
  errorCode: string | null;
  createdAt: string | null;
  markerAction: "accepted" | "dismissed" | null;
  runCount: number;
  authorityChanged: boolean;
  marksChanged: boolean;
};

export type TheoryAiSettings = { enabled: boolean; runLimit: number; suggestMinimum: number };

export type TheoryAiError =
  | "forbidden"
  | "not_configured"
  | "in_progress"
  | "limit"
  | "finalised"
  | "stale"
  | "conflict"
  | "busy"
  | "unavailable"
  | "not_found"
  | "unknown";

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function num(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function points(raw: unknown): TheoryAiPoint[] {
  return (Array.isArray(raw) ? raw : []).flatMap((value) => {
    const item = record(value);
    const marks = num(item?.marks);
    const awarded = num(item?.awarded);
    if (!item || typeof item.text !== "string" || marks === null || awarded === null) return [];
    return [{
      text: item.text,
      marks,
      awarded,
      evidence: typeof item.evidence === "string" && item.evidence ? item.evidence : null,
      targetKey: typeof item.targetKey === "string" ? item.targetKey : "",
    }];
  });
}

export function parseTheoryAiRun(raw: unknown): TheoryAiRun | null {
  const row = record(raw);
  if (!row || typeof row.id !== "string" || typeof row.attemptQuestionId !== "string") return null;
  const status = row.status === "succeeded" || row.status === "failed" ? row.status : "pending";
  const result = record(row.result);
  const marks = record(row.suggestedMarks);
  return {
    id: row.id,
    attemptQuestionId: row.attemptQuestionId,
    status,
    decision: row.decision === "suggested" || row.decision === "needs_manual_review" ? row.decision : null,
    providerCalled: row.providerCalled === true,
    provider: typeof row.provider === "string" ? row.provider : "",
    model: typeof row.model === "string" ? row.model : "",
    suggestedMarks: marks
      ? Object.fromEntries(Object.entries(marks).flatMap(([key, value]) => (num(value) === null ? [] : [[key, num(value) as number]])))
      : null,
    suggestedTotal: num(row.suggestedTotal),
    maximumTotal: num(row.maximumTotal),
    confidence: num(row.confidence),
    satisfiedPoints: points(result?.satisfiedPoints),
    missingPoints: points(result?.missingPoints),
    reason: typeof result?.reason === "string" ? result.reason : "",
    reviewReasons: (Array.isArray(result?.reviewReasons) ? result.reviewReasons : []).filter(
      (reason): reason is TheoryAiReviewReason => (THEORY_AI_REVIEW_REASONS as readonly unknown[]).includes(reason),
    ),
    errorCode: typeof row.errorCode === "string" ? row.errorCode : null,
    createdAt: typeof row.createdAt === "string" ? row.createdAt : null,
    markerAction: row.markerAction === "accepted" || row.markerAction === "dismissed" ? row.markerAction : null,
    runCount: Math.max(0, Math.trunc(num(row.runCount) ?? 0)),
    authorityChanged: row.authorityChanged === true,
    marksChanged: row.marksChanged === true,
  };
}

export function parseTheoryAiRuns(raw: unknown): Record<string, TheoryAiRun> {
  const row = record(raw);
  const runs = Array.isArray(row?.runs) ? row.runs : [];
  return Object.fromEntries(runs.flatMap((value) => {
    const run = parseTheoryAiRun(value);
    return run ? [[run.attemptQuestionId, run]] : [];
  }));
}

/** A pending suggestion blocks another request until an admin explicitly closes it. Age is not permission to send it again. */
export function theoryAiPendingBlocksRun(status: string) {
  return status === "pending";
}

/** A timed-out run stays pending. The marker can see that state without starting another request. */
export function pendingTheoryAiRun(input: {
  id: string;
  attemptQuestionId: string;
  provider: string;
  model: string;
  runCount: number;
}): TheoryAiRun {
  return {
    id: input.id,
    attemptQuestionId: input.attemptQuestionId,
    status: "pending",
    decision: null,
    providerCalled: true,
    provider: input.provider,
    model: input.model,
    suggestedMarks: null,
    suggestedTotal: null,
    maximumTotal: null,
    confidence: null,
    satisfiedPoints: [],
    missingPoints: [],
    reason: "",
    reviewReasons: [],
    errorCode: null,
    createdAt: new Date().toISOString(),
    markerAction: null,
    runCount: input.runCount,
    authorityChanged: false,
    marksChanged: false,
  };
}

/** A suggestion can be accepted only while nothing it relied on has changed. */
export function theoryAiAcceptable(run: TheoryAiRun | null | undefined) {
  return Boolean(
    run && run.status === "succeeded" && run.decision === "suggested" && run.markerAction === null
      && !run.authorityChanged && !run.marksChanged && run.suggestedMarks,
  );
}

export function mapTheoryAiError(message: string | null | undefined, code?: string | null): TheoryAiError {
  const value = message ?? "";
  if (code === "55P03") return "busy";
  if (value.includes("ASSESSMENT_FORBIDDEN")) return "forbidden";
  if (value.includes("ASSESSMENT_NOT_FOUND") || value.includes("ASSESSMENT_QUESTION_INVALID")) return "not_found";
  if (value.includes("ASSESSMENT_FINALISED")) return "finalised";
  if (value.includes("ASSESSMENT_CONFLICT")) return "conflict";
  if (value.includes("AI_RUN_IN_PROGRESS")) return "in_progress";
  if (value.includes("AI_RUN_LIMIT")) return "limit";
  if (value.includes("AI_SUGGESTION_STALE")) return "stale";
  if (value.includes("AI_SUGGESTION_UNAVAILABLE")) return "stale";
  return "unknown";
}
