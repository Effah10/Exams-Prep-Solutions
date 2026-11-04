/**
 * Tutor answer reservation, dispatch, and completion.
 * Each store call is its own short transaction. The provider call sits between them.
 *
 * DeepSeek chat completions return the result in that same HTTP response. A timeout
 * does not yield a request id, so this server cannot fetch the uncertain result later
 * and must not treat the timeout as proof that no charge occurred. Ask does not send
 * the operation again. reconcileUnknownTutorAnswer records a confirmed result the
 * server already holds for that same operation id.
 */

import { createHash } from "node:crypto";

import type { TutorExternalCitation } from "../external/types.ts";
import { providerFailureCertainty, type TutorAnswerPipelineOutcome } from "./pipeline.ts";
import type { TutorAnswerErrorCode } from "./types.ts";

export type TutorRunStatus = "reserved" | "dispatched" | "succeeded" | "failed" | "unknown";

export type TutorRunSnapshot = {
  runId: string;
  status: TutorRunStatus;
  resumed: boolean;
  answerStatus: "answered" | "insufficient_evidence" | null;
  answerText: string | null;
  citationIds: string[];
  externalCitations: TutorExternalCitation[];
  insufficientReason: string | null;
  errorCode: string | null;
  providerDetail: string | null;
  providerCalled: boolean;
};

export type TutorCompletion = {
  status: "succeeded" | "failed" | "unknown";
  outcomeHash: string;
  provider: string;
  model: string;
  providerCalled: boolean;
  providerDetail: string | null;
  errorCode: string | null;
  answerStatus: "answered" | "insufficient_evidence" | null;
  answerText: string | null;
  citationIds: string[];
  /** Official pages used for verified_external; never shared through the public search cache. */
  externalCitations: TutorExternalCitation[];
  teachingIds: string[];
  syllabusIds: string[];
  insufficientReason: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  estimatedCostUsd: number | null;
  latencyMs: number | null;
  /** Set only by the authorised unknown-run resolution. Omitted from the outcome hash. */
  reconcile?: boolean;
};

export type TutorAnswerRunStore = {
  reserve(input: { operationId: string; questionHash: string }): Promise<TutorRunSnapshot>;
  markDispatched(runId: string): Promise<boolean>;
  complete(runId: string, completion: TutorCompletion): Promise<{ idempotent: boolean }>;
};

export type TutorDispatchResult =
  | { kind: "done"; runId: string; outcome: TutorAnswerPipelineOutcome }
  | { kind: "needs_completion"; runId: string; outcome: TutorAnswerPipelineOutcome; completion: TutorCompletion }
  | { kind: "blocked"; runId: string; error: TutorAnswerErrorCode }
  | { kind: "resumed"; snapshot: TutorRunSnapshot };

export function redactProviderDetail(value: string | null | undefined): string | null {
  if (!value) return null;
  const cleaned = value.replace(/sk-[A-Za-z0-9_-]+/g, "[redacted]").trim().slice(0, 400);
  return cleaned || null;
}

export function completionFromOutcome(
  outcome: TutorAnswerPipelineOutcome,
  meta: { provider: string; model: string; estimatedCostUsd: number | null },
): TutorCompletion {
  const unknown = outcome.status === "failed" && providerFailureCertainty(outcome.errorCode, outcome.detail) === "unknown";
  const status = outcome.status === "succeeded" ? "succeeded" : unknown ? "unknown" : "failed";
  const completion: TutorCompletion = {
    status,
    outcomeHash: "",
    provider: meta.provider,
    model: meta.model,
    providerCalled: outcome.providerCalled,
    providerDetail: redactProviderDetail(outcome.status === "failed" ? outcome.detail : null),
    errorCode: outcome.status === "failed" ? outcome.errorCode : null,
    answerStatus: outcome.status === "succeeded" ? outcome.result.status : null,
    answerText: outcome.status === "succeeded" ? outcome.result.answer : null,
    citationIds: outcome.status === "succeeded" ? outcome.result.citations.map((citation) => citation.sectionId) : [],
    externalCitations: outcome.status === "succeeded" ? [...outcome.result.externalCitations] : [],
    teachingIds: outcome.teachingIds,
    syllabusIds: outcome.syllabusIds,
    insufficientReason: outcome.status === "succeeded" ? outcome.result.insufficientReason : null,
    inputTokens: outcome.usage?.inputTokens ?? null,
    outputTokens: outcome.usage?.outputTokens ?? null,
    cachedInputTokens: outcome.usage?.cachedInputTokens ?? null,
    estimatedCostUsd: meta.estimatedCostUsd,
    latencyMs: outcome.latencyMs,
  };
  completion.outcomeHash = createHash("sha256").update(stableCompletion(completion)).digest("hex");
  return completion;
}

function stableCompletion(completion: TutorCompletion) {
  return JSON.stringify({
    status: completion.status,
    provider: completion.provider,
    model: completion.model,
    providerCalled: completion.providerCalled,
    providerDetail: completion.providerDetail,
    errorCode: completion.errorCode,
    answerStatus: completion.answerStatus,
    answerText: completion.answerText,
    citationIds: completion.citationIds,
    externalCitations: completion.externalCitations,
    teachingIds: completion.teachingIds,
    syllabusIds: completion.syllabusIds,
    insufficientReason: completion.insufficientReason,
    inputTokens: completion.inputTokens,
    outputTokens: completion.outputTokens,
    cachedInputTokens: completion.cachedInputTokens,
    estimatedCostUsd: completion.estimatedCostUsd,
    latencyMs: completion.latencyMs,
  });
}

export function isTutorConflict(error: unknown) {
  return error instanceof Error && error.message.includes("TUTOR_AI_CONFLICT");
}

/**
 * Reserves one operation, persists dispatch, then calls the provider.
 * A later call for a dispatched or unknown operation does not call the provider.
 * If completion persistence fails, the outcome is returned for a completion-only retry.
 */
export async function dispatchTutorAnswer(input: {
  operationId: string;
  questionHash: string;
  store: TutorAnswerRunStore;
  meta: (outcome: TutorAnswerPipelineOutcome) => { provider: string; model: string; estimatedCostUsd: number | null };
  callProvider: () => Promise<TutorAnswerPipelineOutcome>;
}): Promise<TutorDispatchResult> {
  const reserved = await input.store.reserve({ operationId: input.operationId, questionHash: input.questionHash });
  if (reserved.status === "succeeded" || reserved.status === "failed" || reserved.status === "unknown") {
    return { kind: "resumed", snapshot: reserved };
  }
  if (reserved.status === "dispatched") {
    return { kind: "blocked", runId: reserved.runId, error: "unknown_outcome" };
  }
  const acquired = await input.store.markDispatched(reserved.runId);
  if (!acquired) {
    return { kind: "blocked", runId: reserved.runId, error: "in_progress" };
  }
  const outcome = await input.callProvider();
  const completion = completionFromOutcome(outcome, input.meta(outcome));
  try {
    await input.store.complete(reserved.runId, completion);
    return { kind: "done", runId: reserved.runId, outcome };
  } catch (error) {
    if (isTutorConflict(error)) return { kind: "blocked", runId: reserved.runId, error: "conflict" };
    return { kind: "needs_completion", runId: reserved.runId, outcome, completion };
  }
}

/** Writes an already produced outcome. Does not call the provider. */
export async function persistTutorAnswerCompletion(
  store: TutorAnswerRunStore,
  runId: string,
  completion: TutorCompletion,
) {
  return store.complete(runId, completion);
}

/**
 * Authorised resolution of an unknown run. The completion must already be known.
 * This does not call the provider and does not claim the original timeout was free.
 */
export async function reconcileUnknownTutorAnswer(
  store: TutorAnswerRunStore,
  runId: string,
  completion: TutorCompletion,
) {
  if (completion.status === "unknown") throw new Error("TUTOR_AI_INVALID_RESULT");
  return store.complete(runId, { ...completion, reconcile: true });
}
