/**
 * One expansion call for a reserved tutor run.
 * The dispatch row is written before the HTTP call. A later attempt reuses saved phrases.
 * An uncertain call is not sent again. The answer call is a separate step.
 */

import { createHash } from "node:crypto";

import type { ProviderUsage, TheoryAssessmentProvider } from "../../ai/theory-assessment/types.ts";
import type { TutorKnowledgeDocument } from "../knowledge/types.ts";

import {
  buildTutorExpansionUserPrompt,
  searchTutorWithAids,
  TUTOR_EXPANSION_MAX_OUTPUT_TOKENS,
  TUTOR_EXPANSION_SYSTEM,
  parseTutorExpansionOutput,
  retrievalRequestFor,
  type TutorExpansionEvidence,
} from "./expansion.ts";
import { providerFailureCertainty } from "./pipeline.ts";
import { redactProviderDetail } from "./orchestrate.ts";
import type { TutorAnswerErrorCode, TutorAnswerRequest } from "./types.ts";

export type ExpansionStageStatus = "absent" | "dispatched" | "succeeded" | "failed" | "unknown";

export type ExpansionStage = {
  status: ExpansionStageStatus;
  phrases: string[];
  errorCode: string | null;
  latencyMs: number | null;
};

export type ExpansionDispatch = {
  acquired: boolean;
  status: ExpansionStageStatus;
  phrases: string[];
};

export type ExpansionCompletion = {
  status: "succeeded" | "failed" | "unknown";
  outcomeHash: string;
  provider: string;
  model: string;
  phrases: string[];
  errorCode: string | null;
  providerDetail: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cachedInputTokens: number | null;
  estimatedCostUsd: number | null;
  latencyMs: number | null;
};

export type ExpansionResolution =
  | {
      kind: "ready";
      phrases: string[];
      evidence: TutorExpansionEvidence;
      providerCalled: boolean;
      latencyMs: number | null;
      usage: ProviderUsage | null;
      prompt: string | null;
    }
  | { kind: "blocked"; status: ExpansionStageStatus }
  | { kind: "failed"; errorCode: TutorAnswerErrorCode; latencyMs: number | null; usage: ProviderUsage | null }
  | { kind: "unknown"; errorCode: TutorAnswerErrorCode; latencyMs: number | null; usage: ProviderUsage | null }
  | { kind: "conflict" }
  | { kind: "not_sent"; message: string }
  | { kind: "persist_failed"; completion: ExpansionCompletion };

export type ExpansionParentAction = "resume" | "closed" | "unchanged";

/**
 * A confirmed expansion leaves a reserved parent ready for the existing answer decision.
 * An unknown or finished parent stays closed. A dispatched answer is left alone.
 * None of these actions calls a provider.
 */
export function expansionParentAction(parentStatus: string, stageStatus: string): ExpansionParentAction {
  if (parentStatus === "dispatched") return "unchanged";
  if (parentStatus === "reserved" && stageStatus === "succeeded") return "resume";
  return "closed";
}

/** Saves a confirmed expansion result the caller already holds. Rejects another unknown outcome. */
export async function reconcileUnknownTutorExpansion(input: {
  completion: ExpansionCompletion;
  save: (completion: ExpansionCompletion) => Promise<{ idempotent: boolean; parentAction: ExpansionParentAction }>;
}) {
  if (input.completion.status === "unknown") throw new Error("TUTOR_AI_INVALID_RESULT");
  return input.save(input.completion);
}

export function expansionOutcomeHash(completion: Omit<ExpansionCompletion, "outcomeHash">) {
  return createHash("sha256")
    .update(
      JSON.stringify({
        status: completion.status,
        provider: completion.provider,
        model: completion.model,
        phrases: completion.phrases,
        errorCode: completion.errorCode,
        providerDetail: completion.providerDetail,
        inputTokens: completion.inputTokens,
        outputTokens: completion.outputTokens,
        cachedInputTokens: completion.cachedInputTokens,
        estimatedCostUsd: completion.estimatedCostUsd,
        latencyMs: completion.latencyMs,
      }),
    )
    .digest("hex");
}

function mapProviderError(error: string): TutorAnswerErrorCode {
  if (
    error === "timeout" ||
    error === "rate_limited" ||
    error === "insufficient_balance" ||
    error === "authentication" ||
    error === "unavailable"
  ) {
    return error;
  }
  return "provider_error";
}

function completionFor(
  status: ExpansionCompletion["status"],
  input: {
    provider: string;
    model: string;
    phrases: string[];
    errorCode: string | null;
    providerDetail: string | null;
    usage: ProviderUsage | null;
    latencyMs: number;
    estimatedCostUsd: number | null;
  },
): ExpansionCompletion {
  const completion: ExpansionCompletion = {
    status,
    outcomeHash: "",
    provider: input.provider,
    model: input.model,
    phrases: status === "succeeded" ? input.phrases : [],
    errorCode: status === "succeeded" ? null : input.errorCode,
    providerDetail: redactProviderDetail(input.providerDetail),
    inputTokens: input.usage?.inputTokens ?? null,
    outputTokens: input.usage?.outputTokens ?? null,
    cachedInputTokens: input.usage?.cachedInputTokens ?? null,
    estimatedCostUsd: input.estimatedCostUsd,
    latencyMs: input.latencyMs,
  };
  completion.outcomeHash = expansionOutcomeHash(completion);
  return completion;
}

function isConflict(error: unknown) {
  return error instanceof Error && error.message.includes("TUTOR_AI_CONFLICT");
}

const STORED_ERRORS = new Set<TutorAnswerErrorCode>([
  "timeout",
  "unavailable",
  "rate_limited",
  "insufficient_balance",
  "authentication",
  "invalid_output",
  "provider_error",
]);

function storedError(code: string | null, fallback: TutorAnswerErrorCode): TutorAnswerErrorCode {
  return code && STORED_ERRORS.has(code as TutorAnswerErrorCode) ? (code as TutorAnswerErrorCode) : fallback;
}

export async function resolveTutorExpansion(input: {
  documents: readonly TutorKnowledgeDocument[];
  request: TutorAnswerRequest;
  providerName: string;
  model: string;
  timeoutMs: number;
  provider: TheoryAssessmentProvider;
  readStage: () => Promise<ExpansionStage>;
  markDispatched: () => Promise<ExpansionDispatch>;
  completeStage: (completion: ExpansionCompletion) => Promise<void>;
  estimateCost?: (usage: ProviderUsage | null) => number | null;
  evidenceFor?: (phrases: readonly string[]) => Promise<TutorExpansionEvidence>;
}): Promise<ExpansionResolution> {
  let stage: ExpansionStage;
  try {
    stage = await input.readStage();
  } catch (error) {
    return { kind: "not_sent", message: error instanceof Error ? error.message : "error" };
  }
  if (stage.status === "failed") {
    return { kind: "failed", errorCode: storedError(stage.errorCode, "provider_error"), latencyMs: stage.latencyMs, usage: null };
  }
  if (stage.status === "unknown") {
    return { kind: "unknown", errorCode: storedError(stage.errorCode, "timeout"), latencyMs: stage.latencyMs, usage: null };
  }
  if (stage.status === "dispatched") {
    return { kind: "blocked", status: stage.status };
  }

  let phrases = stage.phrases;
  let providerCalled = false;
  let latencyMs: number | null = null;
  let usage: ProviderUsage | null = null;
  let prompt: string | null = null;

  if (stage.status !== "succeeded") {
    let marked: ExpansionDispatch;
    try {
      marked = await input.markDispatched();
    } catch (error) {
      return { kind: "not_sent", message: error instanceof Error ? error.message : "error" };
    }
    if (!marked.acquired) {
      if (marked.status === "succeeded") phrases = marked.phrases;
      else if (marked.status === "failed") return { kind: "failed", errorCode: "provider_error", latencyMs: null, usage: null };
      else return { kind: "blocked", status: marked.status };
    } else {
      providerCalled = true;
      prompt = buildTutorExpansionUserPrompt(input.request.question, input.request.languageCode);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), input.timeoutMs);
      const started = Date.now();
      try {
        const response = await input.provider.assess({
          system: TUTOR_EXPANSION_SYSTEM,
          user: prompt,
          maxOutputTokens: TUTOR_EXPANSION_MAX_OUTPUT_TOKENS,
          signal: controller.signal,
        });
        latencyMs = Date.now() - started;
        usage = response.usage;
        const cost = input.estimateCost?.(usage) ?? null;
        if (!response.ok) {
          const errorCode = mapProviderError(response.error);
          const certainty = providerFailureCertainty(errorCode, response.detail);
          const status = certainty === "unknown" ? "unknown" : "failed";
          try {
            await input.completeStage(
              completionFor(status, {
                provider: input.providerName,
                model: input.model,
                phrases: [],
                errorCode,
                providerDetail: response.detail,
                usage,
                latencyMs,
                estimatedCostUsd: cost,
              }),
            );
          } catch (error) {
            if (isConflict(error)) return { kind: "conflict" };
            return {
              kind: "persist_failed",
              completion: completionFor(status, {
                provider: input.providerName,
                model: input.model,
                phrases: [],
                errorCode,
                providerDetail: response.detail,
                usage,
                latencyMs,
                estimatedCostUsd: cost,
              }),
            };
          }
          if (status === "unknown") return { kind: "unknown", errorCode, latencyMs, usage };
          return { kind: "failed", errorCode, latencyMs, usage };
        }

        const parsed = parseTutorExpansionOutput(response.content, input.request.question);
        if (!parsed.ok) {
          const invalid = completionFor("failed", {
            provider: input.providerName,
            model: input.model,
            phrases: [],
            errorCode: "invalid_output",
            providerDetail: "expansion output failed validation",
            usage,
            latencyMs,
            estimatedCostUsd: cost,
          });
          try {
            await input.completeStage(invalid);
          } catch (error) {
            if (isConflict(error)) return { kind: "conflict" };
            return { kind: "persist_failed", completion: invalid };
          }
          return { kind: "failed", errorCode: "invalid_output", latencyMs, usage };
        }
        phrases = parsed.phrases;
        const saved = completionFor("succeeded", {
          provider: input.providerName,
          model: input.model,
          phrases,
          errorCode: null,
          providerDetail: null,
          usage,
          latencyMs,
          estimatedCostUsd: cost,
        });
        try {
          await input.completeStage(saved);
        } catch (error) {
          if (isConflict(error)) return { kind: "conflict" };
          return { kind: "persist_failed", completion: saved };
        }
      } catch (error) {
        latencyMs = Date.now() - started;
        const detail = error instanceof Error ? error.name : "error";
        const uncertain = completionFor("unknown", {
          provider: input.providerName,
          model: input.model,
          phrases: [],
          errorCode: "provider_error",
          providerDetail: detail,
          usage: null,
          latencyMs,
          estimatedCostUsd: null,
        });
        try {
          await input.completeStage(uncertain);
        } catch (persistError) {
          if (isConflict(persistError)) return { kind: "conflict" };
          return { kind: "persist_failed", completion: uncertain };
        }
        return { kind: "unknown", errorCode: "provider_error", latencyMs, usage: null };
      } finally {
        clearTimeout(timer);
      }
    }
  }

  const evidence = input.evidenceFor
    ? await input.evidenceFor(phrases)
    : searchTutorWithAids(input.documents, retrievalRequestFor(input.request), phrases);
  return { kind: "ready", phrases, evidence, providerCalled, latencyMs, usage, prompt };
}
