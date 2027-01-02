/** AI theory marking: provider contract. Pure — no secrets, no I/O. */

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
