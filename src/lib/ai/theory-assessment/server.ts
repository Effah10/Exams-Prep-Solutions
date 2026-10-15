import "server-only";

import { mapTheoryAiError, parseTheoryAiRun, type TheoryAiError, type TheoryAiRun, type TheoryAiSettings } from "@/lib/admin/theory-ai-marking";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { createSupabaseServerClient } from "@/lib/supabase/server";

import { AI_RUN_LIMIT, estimateCostUsd, parseTheoryAiConfig, type TheoryAiConfig } from "./config";
import { parseGradingContext } from "./grading-input";
import { assessGradingContext, type PipelineOutcome } from "./pipeline";
import { createDeepSeekProvider } from "./providers/deepseek";
import { createFakeProvider } from "./providers/fake";
import type { TheoryAssessmentProvider } from "./types";

type EnabledConfig = Extract<TheoryAiConfig, { enabled: true }>;

let cached: TheoryAiConfig | undefined;
let reported = false;

export function getTheoryAiConfig(): TheoryAiConfig {
  cached ??= parseTheoryAiConfig(process.env);
  if (!cached.enabled && cached.reason === "invalid" && !reported) {
    reported = true;
    console.error(`[theory-ai] disabled: ${cached.problems.join("; ")}`);
  }
  return cached;
}

/** What the browser may know: whether the feature is on, never which key or endpoint. */
export function getTheoryAiSettings(): TheoryAiSettings {
  const config = getTheoryAiConfig();
  return { enabled: config.enabled, runLimit: AI_RUN_LIMIT, suggestMinimum: config.enabled ? config.suggestMinimum : 0.8 };
}

function providerFor(config: EnabledConfig): TheoryAssessmentProvider {
  if (config.provider === "deepseek") return createDeepSeekProvider({ apiKey: config.apiKey, model: config.model, baseUrl: config.baseUrl });
  return createFakeProvider(config.fakeOutcome, config.model);
}

/** Provider and model come from server config, never from the model's own claims. */
function outcomePayload(config: EnabledConfig, outcome: PipelineOutcome) {
  const result = outcome.result;
  return {
    status: outcome.status,
    provider: config.provider,
    model: config.model,
    providerCalled: outcome.providerCalled,
    decision: result?.decision ?? null,
    suggestedMarks: result && Object.keys(result.suggestedMarks).length ? result.suggestedMarks : null,
    confidence: result && (outcome.providerCalled || result.decision === "suggested") ? result.confidence : null,
    result: result
      ? {
        satisfiedPoints: result.satisfiedPoints,
        missingPoints: result.missingPoints,
        reason: result.reason,
        reviewReasons: result.reviewReasons,
        suggestMinimum: config.suggestMinimum,
      }
      : null,
    errorCode: outcome.errorCode ?? null,
    inputTokens: outcome.usage?.inputTokens ?? null,
    outputTokens: outcome.usage?.outputTokens ?? null,
    cachedInputTokens: outcome.usage?.cachedInputTokens ?? null,
    estimatedCostUsd: estimateCostUsd(config.pricing, outcome.usage ?? null),
    latencyMs: outcome.latencyMs ?? null,
  };
}

export type RunTheoryAiResult = { ok: true; run: TheoryAiRun } | { ok: false; error: TheoryAiError };

/**
 * Starts a run with the marker's own session (permission, duplicate and finalised checks
 * happen in the database), calls the provider, then records the validated outcome with
 * the service role so a marker cannot write provider results.
 */
export async function runTheoryAiSuggestion(attemptId: string, attemptQuestionId: string): Promise<RunTheoryAiResult> {
  const config = getTheoryAiConfig();
  if (!config.enabled) return { ok: false, error: "not_configured" };

  const supabase = await createSupabaseServerClient();
  const { data: begun, error: beginError } = await supabase.rpc("admin_begin_theory_ai_run", {
    p_attempt_id: attemptId,
    p_attempt_question_id: attemptQuestionId,
    p_provider: config.provider,
    p_model: config.model,
  });
  if (beginError) {
    const mapped = mapTheoryAiError(beginError.message, beginError.code);
    if (mapped === "unknown") console.error("[theory-ai] begin", beginError.code, beginError.message);
    return { ok: false, error: mapped === "unknown" ? "unavailable" : mapped };
  }
  const runId = (begun as { runId?: unknown } | null)?.runId;
  if (typeof runId !== "string") return { ok: false, error: "unavailable" };

  const outcome = await assessGradingContext(parseGradingContext(begun), providerFor(config), config);
  if (outcome.status === "failed") {
    console.error(`[theory-ai] run ${runId} ${config.provider}/${config.model} failed: ${outcome.errorCode} ${outcome.detail ?? ""}`.trim());
  }

  const { data, error } = await createSupabaseAdminClient().rpc("theory_ai_complete_run", {
    p_run_id: runId,
    p_outcome: outcomePayload(config, outcome),
  });
  if (error) {
    console.error(`[theory-ai] complete ${runId}`, error.code, error.message);
    return { ok: false, error: "unavailable" };
  }
  const run = parseTheoryAiRun(data);
  return run ? { ok: true, run } : { ok: false, error: "unavailable" };
}
