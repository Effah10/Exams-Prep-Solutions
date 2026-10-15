/**
 * Parses AI theory marking settings from an env object. Pure so it can be tested;
 * the server reads process.env through ./server.ts. Real provider calls are off unless
 * THEORY_AI_PROVIDER is set explicitly — an API key alone enables nothing.
 */

import { DEEPSEEK_DEFAULT_BASE_URL, DEEPSEEK_MODELS } from "./providers/deepseek.ts";
import { FAKE_OUTCOMES, type FakeOutcome } from "./providers/fake.ts";

export const AI_RUN_LIMIT = 6;

export type TheoryAiPricing = { inputPerMTok: number; cachedInputPerMTok: number; outputPerMTok: number };

type Common = {
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  suggestMinimum: number;
  pricing: TheoryAiPricing | null;
};

export type TheoryAiConfig =
  | { enabled: false; reason: "disabled" | "invalid"; problems: string[] }
  | (Common & { enabled: true; provider: "deepseek"; apiKey: string; baseUrl: string })
  | (Common & { enabled: true; provider: "fake"; fakeOutcome: FakeOutcome });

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

function pricing(env: Env, problems: string[]): TheoryAiPricing | null {
  const keys = ["THEORY_AI_INPUT_COST_PER_MTOK", "THEORY_AI_CACHED_INPUT_COST_PER_MTOK", "THEORY_AI_OUTPUT_COST_PER_MTOK"];
  if (keys.every((key) => !env[key]?.trim())) return null;
  const input = number(env, keys[0], NaN, 0, 1000, problems);
  const output = number(env, keys[2], NaN, 0, 1000, problems);
  const cached = number(env, keys[1], input, 0, 1000, problems);
  if (!Number.isFinite(input) || !Number.isFinite(output)) {
    problems.push("THEORY_AI_INPUT_COST_PER_MTOK and THEORY_AI_OUTPUT_COST_PER_MTOK must both be set to record cost");
    return null;
  }
  return { inputPerMTok: input, cachedInputPerMTok: cached, outputPerMTok: output };
}

export function parseTheoryAiConfig(env: Env): TheoryAiConfig {
  const provider = (env.THEORY_AI_PROVIDER ?? "").trim().toLowerCase() || "none";
  if (provider === "none" || provider === "off" || provider === "disabled") return { enabled: false, reason: "disabled", problems: [] };

  const problems: string[] = [];
  if (Object.keys(env).some((key) => key.startsWith("NEXT_PUBLIC_") && /DEEPSEEK|GEMINI|THEORY_AI/.test(key))) {
    problems.push("AI provider settings must never use the NEXT_PUBLIC_ prefix");
  }
  const common = {
    timeoutMs: Math.round(number(env, "THEORY_AI_TIMEOUT_MS", 30000, 5000, 120000, problems)),
    maxOutputTokens: Math.round(number(env, "THEORY_AI_MAX_OUTPUT_TOKENS", 1500, 300, 8000, problems)),
    suggestMinimum: number(env, "THEORY_AI_SUGGEST_MIN_CONFIDENCE", 0.8, 0.5, 1, problems),
    pricing: pricing(env, problems),
  };

  if (provider === "fake") {
    if (env.NODE_ENV === "production") problems.push("The fake provider is not allowed in production");
    const outcome = (env.THEORY_AI_FAKE_OUTCOME ?? "ok").trim() as FakeOutcome;
    if (!FAKE_OUTCOMES.includes(outcome)) problems.push("THEORY_AI_FAKE_OUTCOME is not recognised");
    if (problems.length) return { enabled: false, reason: "invalid", problems };
    return { enabled: true, provider: "fake", model: "fake-theory-v1", fakeOutcome: outcome, ...common };
  }

  if (provider === "deepseek") {
    const model = (env.THEORY_AI_MODEL ?? "").trim() || "deepseek-flash";
    if (!(DEEPSEEK_MODELS as readonly string[]).includes(model)) problems.push(`THEORY_AI_MODEL must be one of ${DEEPSEEK_MODELS.join(", ")}`);
    const apiKey = (env.DEEPSEEK_API_KEY ?? "").trim();
    if (!apiKey) problems.push("DEEPSEEK_API_KEY is required when THEORY_AI_PROVIDER=deepseek");
    else if (apiKey.length < 20 || apiKey.length > 300 || /\s/.test(apiKey)) problems.push("DEEPSEEK_API_KEY is not in the expected format");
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

  return { enabled: false, reason: "invalid", problems: [`THEORY_AI_PROVIDER "${provider}" is not supported`] };
}

export function estimateCostUsd(
  pricing: TheoryAiPricing | null,
  usage: { inputTokens: number | null; outputTokens: number | null; cachedInputTokens: number | null } | null,
) {
  if (!pricing || !usage || usage.inputTokens === null || usage.outputTokens === null) return null;
  const cached = Math.min(usage.cachedInputTokens ?? 0, usage.inputTokens);
  const cost = ((usage.inputTokens - cached) * pricing.inputPerMTok + cached * pricing.cachedInputPerMTok + usage.outputTokens * pricing.outputPerMTok) / 1_000_000;
  return Math.round(cost * 1_000_000) / 1_000_000;
}
