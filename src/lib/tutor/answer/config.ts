/**
 * Tutor answer pilot settings. Independent of THEORY_AI_* so enabling the tutor
 * does not enable theory marking.
 */

import { DEEPSEEK_DEFAULT_BASE_URL, DEEPSEEK_MODELS } from "../../ai/theory-assessment/providers/deepseek.ts";

import { TUTOR_FAKE_OUTCOMES, type TutorFakeOutcome } from "./providers/fake.ts";

export const TUTOR_AI_RUN_LIMIT = 20;
export const TUTOR_AI_MAX_QUESTION_CHARS = 500;
export const TUTOR_AI_MAX_ANSWER_CHARS = 4000;

export type TutorAiPricing = { inputPerMTok: number; cachedInputPerMTok: number; outputPerMTok: number };

type Common = {
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  pricing: TutorAiPricing | null;
  runLimit: number;
  /** Off unless TUTOR_QUERY_EXPANSION=on. DeepSeek answers stay available either way. */
  queryExpansion: boolean;
};

export type TutorAiConfig =
  | { enabled: false; reason: "disabled" | "invalid"; problems: string[] }
  | (Common & { enabled: true; provider: "deepseek"; apiKey: string; baseUrl: string })
  | (Common & { enabled: true; provider: "fake"; fakeOutcome: TutorFakeOutcome });

type Env = Record<string, string | undefined>;

function number(env: Env, key: string, fallback: number, min: number, max: number, problems: string[]) {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) {
    problems.push(`${key} must be a number from ${min} to ${max}`);
    return fallback;
  }
  return value;
}

function pricing(env: Env, problems: string[]): TutorAiPricing | null {
  const keys = ["TUTOR_AI_INPUT_COST_PER_MTOK", "TUTOR_AI_CACHED_INPUT_COST_PER_MTOK", "TUTOR_AI_OUTPUT_COST_PER_MTOK"];
  if (keys.every((key) => !env[key]?.trim())) return null;
  const input = number(env, keys[0], NaN, 0, 1000, problems);
  const output = number(env, keys[2], NaN, 0, 1000, problems);
  const cached = number(env, keys[1], input, 0, 1000, problems);
  if (!Number.isFinite(input) || !Number.isFinite(output)) {
    problems.push("TUTOR_AI_INPUT_COST_PER_MTOK and TUTOR_AI_OUTPUT_COST_PER_MTOK must both be set to record cost");
    return null;
  }
  return { inputPerMTok: input, cachedInputPerMTok: cached, outputPerMTok: output };
}

export function parseTutorAiConfig(env: Env): TutorAiConfig {
  const provider = (env.TUTOR_AI_PROVIDER ?? "").trim().toLowerCase() || "none";
  if (provider === "none" || provider === "off" || provider === "disabled") {
    return { enabled: false, reason: "disabled", problems: [] };
  }

  const problems: string[] = [];
  if (Object.keys(env).some((key) => key.startsWith("NEXT_PUBLIC_") && /DEEPSEEK|TUTOR_AI|THEORY_AI/.test(key))) {
    problems.push("AI provider settings must never use the NEXT_PUBLIC_ prefix");
  }
  const expansionFlag = (env.TUTOR_QUERY_EXPANSION ?? "").trim().toLowerCase();
  const queryExpansion = expansionFlag === "on" || expansionFlag === "true" || expansionFlag === "1" || expansionFlag === "yes";
  if (expansionFlag && !queryExpansion && expansionFlag !== "off" && expansionFlag !== "false" && expansionFlag !== "0" && expansionFlag !== "no") {
    problems.push("TUTOR_QUERY_EXPANSION must be off or on");
  }
  const common = {
    timeoutMs: Math.round(number(env, "TUTOR_AI_TIMEOUT_MS", 30000, 5000, 120000, problems)),
    maxOutputTokens: Math.round(number(env, "TUTOR_AI_MAX_OUTPUT_TOKENS", 1200, 200, 4000, problems)),
    pricing: pricing(env, problems),
    runLimit: Math.round(number(env, "TUTOR_AI_RUN_LIMIT", TUTOR_AI_RUN_LIMIT, 1, 100, problems)),
    queryExpansion,
  };

  if (provider === "fake") {
    if (env.NODE_ENV === "production") problems.push("The fake provider is not allowed in production");
    const outcome = (env.TUTOR_AI_FAKE_OUTCOME ?? "ok").trim() as TutorFakeOutcome;
    if (!TUTOR_FAKE_OUTCOMES.includes(outcome)) problems.push("TUTOR_AI_FAKE_OUTCOME is not recognised");
    if (problems.length) return { enabled: false, reason: "invalid", problems };
    return { enabled: true, provider: "fake", model: "fake-tutor-v1", fakeOutcome: outcome, ...common };
  }

  if (provider === "deepseek") {
    const model = (env.TUTOR_AI_MODEL ?? "").trim() || "deepseek-flash";
    if (!(DEEPSEEK_MODELS as readonly string[]).includes(model)) {
      problems.push(`TUTOR_AI_MODEL must be one of ${DEEPSEEK_MODELS.join(", ")}`);
    }
    const apiKey = (env.DEEPSEEK_API_KEY ?? "").trim();
    if (!apiKey) problems.push("DEEPSEEK_API_KEY is required when TUTOR_AI_PROVIDER=deepseek");
    else if (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey)) {
      problems.push("DEEPSEEK_API_KEY is not in the expected format");
    }
    const baseUrl = (env.DEEPSEEK_BASE_URL ?? "").trim() || DEEPSEEK_DEFAULT_BASE_URL;
    let secure = false;
    try {
      secure = new URL(baseUrl).protocol === "https:";
    } catch {
      secure = false;
    }
    if (!secure) problems.push("DEEPSEEK_BASE_URL must be an https URL");
    if (problems.length) return { enabled: false, reason: "invalid", problems };
    return { enabled: true, provider: "deepseek", model, apiKey, baseUrl, ...common };
  }

  return { enabled: false, reason: "invalid", problems: [`TUTOR_AI_PROVIDER "${provider}" is not supported`] };
}

export function estimateTutorCostUsd(
  pricing: TutorAiPricing | null,
  usage: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null } | null,
) {
  if (!pricing || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  const cost =
    ((usage.inputTokens - cached) * pricing.inputPerMTok +
      cached * pricing.cachedInputPerMTok +
      usage.outputTokens * pricing.outputPerMTok) /
    1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
