export type TutorExternalSearchProviderId = "tavily" | "deepseek" | "fake";

export type TutorExternalSearchHit = {
  url: string;
  title: string;
  /** Short discovery snippet — not enough alone for verified_external. */
  snippet: string;
  /** Longer model-oriented summary when the provider returns one — discovery only. */
  summary: string;
  /** Full or partial page text. Required for verified_external (not snippet/summary). */
  content: string;
  publishedAt: string | null;
  provider: TutorExternalSearchProviderId;
};

export type TutorExternalCitationPassage = {
  /** PDF page number when known; null for HTML or unknown provenance. */
  page: number | null;
  text: string;
};

export type TutorExternalCitation = {
  /** Official URL; may include #page=N when a supporting PDF page is known. */
  url: string;
  /** Document title for the citation heading (not a page label). */
  title: string;
  host: string;
  /**
   * Clean evidence text for the model and claim checks (no extraction markers).
   * Includes sitting scope when needed for grounding.
   */
  excerpt: string;
  publishedAt: string | null;
  retrievedAt: string;
  /** Supporting PDF page numbers in document order; omit or empty when unknown. */
  pages?: number[];
  /** Sitting/category line kept separate from the quoted rule in the UI. */
  scopeLabel?: string | null;
  /** Compact rule quote for the closed citation card. */
  preview?: string | null;
  /** Page-separated clean passages for View passage (noncontiguous pages stay distinct). */
  passages?: TutorExternalCitationPassage[];
};

export type TutorExamScope = {
  countryCode: string;
  curriculumCode: string;
  qualification: string;
  /** Calendar year of the examination sitting, e.g. 2025. */
  examinationPeriod: number | null;
  /** school | private | null when unspecified. */
  candidateCategory: "school" | "private" | null;
  subjectId: string;
};

export type TutorExternalSearchRequest = {
  query: string;
  maxResults: number;
  includeHosts: readonly string[];
  /** Original educational question, truncated; never includes student identifiers. */
  originalQuestion: string;
};

export type TutorExternalSearchProviderResult =
  | { ok: true; hits: TutorExternalSearchHit[]; provider: TutorExternalSearchProviderId; latencyMs: number }
  | {
      ok: false;
      provider: TutorExternalSearchProviderId;
      error:
        | "unavailable"
        | "authentication"
        | "rate_limited"
        | "insufficient_balance"
        | "timeout"
        | "quota_exhausted"
        | "invalid";
      detail?: string;
      latencyMs: number;
    };

export type TutorExternalSearchProvider = {
  id: TutorExternalSearchProviderId;
  search(input: TutorExternalSearchRequest, signal?: AbortSignal): Promise<TutorExternalSearchProviderResult>;
};

export type TutorExternalBudgetScope = {
  studentId: string;
  operationId: string;
  dayKey: string;
  monthKey: string;
};

export type TutorExternalBudgetReserveResult =
  | { ok: true; reservationId: string; cacheEligible: boolean }
  | { ok: false; reason: "student_day_limit" | "app_day_limit" | "month_limit" | "operation_exists" | "busy" | "unavailable" };

export type TutorExternalLedgerStatus = "reserved" | "dispatched" | "completed" | "uncertain" | "failed";

export type TutorExternalBudgetStore = {
  reserve(scope: TutorExternalBudgetScope): Promise<TutorExternalBudgetReserveResult>;
  /** Call immediately before the provider HTTP request. */
  markDispatched(reservationId: string, provider: TutorExternalSearchProviderId): Promise<void>;
  /** Confirmed finished response (success or finished error). Counts as a used credit. */
  complete(reservationId: string, meta: { provider: TutorExternalSearchProviderId; cacheHit: boolean }): Promise<void>;
  /**
   * Ambiguous timeout after dispatch. Must not release the reservation —
   * it continues to count against budgets.
   */
  markUncertain(reservationId: string, provider: TutorExternalSearchProviderId): Promise<void>;
  /** Alias for confirmed finished errors; still records the credit. */
  fail(reservationId: string, meta: { provider: TutorExternalSearchProviderId; cacheHit: boolean }): Promise<void>;
  counts(scope: Pick<TutorExternalBudgetScope, "studentId" | "dayKey" | "monthKey">): Promise<{
    studentDay: number;
    appDay: number;
    month: number;
  }>;
};

export type TutorExternalCacheEntry = {
  hits: TutorExternalSearchHit[];
  provider: TutorExternalSearchProviderId;
  domainPolicyVersion: string;
  expiresAt: number;
};

export type TutorExternalCacheStore = {
  get(key: string): Promise<TutorExternalCacheEntry | null>;
  set(key: string, entry: TutorExternalCacheEntry): Promise<void>;
};

export type TutorExternalProviderQuotaStore = {
  isFreeExhausted(provider: "tavily" | "deepseek"): Promise<boolean>;
  markFreeExhausted(provider: "tavily" | "deepseek", at?: Date): Promise<void>;
  markFreeRenewed(provider: "tavily" | "deepseek", at?: Date): Promise<void>;
  /** Track DeepSeek Search spend separately from shared request caps. */
  addSpend(provider: "deepseek", usd: number, monthKey: string): Promise<void>;
  spendUsd(provider: "deepseek", monthKey: string): Promise<number>;
};

/** Approximate DeepSeek Search charge when need_content is true (~$0.75 / 1k). */
export const TUTOR_DEEPSEEK_SEARCH_USD_PER_REQUEST = 0.00075;

/** Minimum official page body length required for verified_external (content field only). */
export const TUTOR_EXTERNAL_MIN_CONTENT_CHARS = 120;
