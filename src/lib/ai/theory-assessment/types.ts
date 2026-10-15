/** AI theory marking: provider contract and shared result types. Pure — no secrets, no I/O. */

export type ProviderErrorCode =
  | "timeout"
  | "unavailable"
  | "rate_limited"
  | "insufficient_balance"
  | "authentication"
  | "bad_request"
  | "content_filtered"
  | "truncated"
  | "empty_output"
  | "provider_error";

export type ProviderUsage = {
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
};

export type ProviderRequest = {
  system: string;
  user: string;
  maxOutputTokens: number;
  signal: AbortSignal;
};

/** `detail` is for server logs only. It never contains credentials. */
export type ProviderResponse =
  | { ok: true; content: string; usage: ProviderUsage }
  | { ok: false; error: ProviderErrorCode; usage: ProviderUsage | null; detail: string };

/**
 * One AI vendor. Providers only transport a provider-neutral prompt and return raw text;
 * every grading rule and every output check lives outside the provider.
 */
export interface TheoryAssessmentProvider {
  readonly id: string;
  readonly model: string;
  assess(request: ProviderRequest): Promise<ProviderResponse>;
}

export type ReviewReason =
  | "no_approved_guide"
  | "guide_not_mapped"
  | "guide_incomplete"
  | "question_changed"
  | "guide_changed_after_submission"
  | "marks_not_configured"
  | "marks_conflict"
  | "possible_instructions"
  | "evidence_not_found"
  | "model_requested_review"
  | "low_confidence";

export type PointResult = {
  pointId: string;
  text: string;
  marks: number;
  awarded: number;
  evidence: string | null;
  targetKey: string;
};

/** Validated suggestion. Totals, maximums, provider and model come from trusted server context. */
export type TheoryAssessmentResult = {
  suggestedMark: number;
  maximumMark: number;
  suggestedMarks: Record<string, number>;
  confidence: number;
  decision: "suggested" | "needs_manual_review";
  satisfiedPoints: PointResult[];
  missingPoints: PointResult[];
  reason: string;
  reviewReasons: ReviewReason[];
  provider: string;
  model: string;
};
