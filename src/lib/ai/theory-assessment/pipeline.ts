/**
 * One grading attempt: plan, call the provider if needed, validate. Pure apart from the
 * provider call, so the server action, the dev fixture and the evaluation harness share it.
 */

import { SYSTEM_PROMPT, buildUserPrompt, planGrading, type GradingContext } from "./grading-input.ts";
import { blankResult, evaluateModelOutput } from "./result.ts";
import type { ProviderUsage, TheoryAssessmentProvider, TheoryAssessmentResult } from "./types.ts";

export type PipelineOptions = { timeoutMs: number; maxOutputTokens: number; suggestMinimum: number };

export type PipelineOutcome = {
  status: "succeeded" | "failed";
  providerCalled: boolean;
  result?: TheoryAssessmentResult;
  errorCode?: string;
  usage?: ProviderUsage | null;
  latencyMs?: number;
  /** Server-log detail. Never shown to markers. */
  detail?: string;
};

export async function assessGradingContext(
  context: GradingContext | null,
  provider: TheoryAssessmentProvider,
  options: PipelineOptions,
): Promise<PipelineOutcome> {
  const identity = { provider: provider.id, model: provider.model };
  if (!context) return { status: "failed", providerCalled: false, errorCode: "invalid_context" };
  const plan = planGrading(context);

  if (plan.kind === "manual") {
    return {
      status: "succeeded",
      providerCalled: false,
      result: {
        suggestedMark: 0,
        maximumMark: context.scheme.maximum ?? 0,
        suggestedMarks: {},
        confidence: 0,
        decision: "needs_manual_review",
        satisfiedPoints: [],
        missingPoints: [],
        reason: "",
        reviewReasons: plan.reasons,
        ...identity,
      },
    };
  }
  if (plan.kind === "blank") return { status: "succeeded", providerCalled: false, result: blankResult(plan, identity) };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const started = Date.now();
  try {
    const response = await provider.assess({
      system: SYSTEM_PROMPT,
      user: buildUserPrompt(plan),
      maxOutputTokens: options.maxOutputTokens,
      signal: controller.signal,
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return { status: "failed", providerCalled: true, errorCode: response.error, usage: response.usage, latencyMs, detail: response.detail };
    }
    const evaluated = evaluateModelOutput(response.content, plan, { suggestMinimum: options.suggestMinimum }, identity);
    if (!evaluated.ok) {
      return { status: "failed", providerCalled: true, errorCode: evaluated.error, usage: response.usage, latencyMs, detail: `rejected ${evaluated.error}` };
    }
    return { status: "succeeded", providerCalled: true, result: evaluated.result, usage: response.usage, latencyMs };
  } catch (error) {
    return {
      status: "failed",
      providerCalled: true,
      errorCode: "provider_error",
      latencyMs: Date.now() - started,
      detail: error instanceof Error ? error.name : "error",
    };
  } finally {
    clearTimeout(timer);
  }
}
