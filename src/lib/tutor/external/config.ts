/**
 * External search settings. Off unless explicitly enabled for the allowlist pilot.
 */

import { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION } from "./policy.ts";
import type { TutorExternalSearchProviderId } from "./types.ts";

export const TUTOR_EXTERNAL_DEFAULTS = {
  maxResults: 3,
  timeoutMs: 8_000,
  /** Must fit official WAEC registration manuals (~275KB observed for 2026 PC-2). */
  maxBytes: 400_000,
  cacheTtlHours: 24,
  studentDayLimit: 5,
  appDayLimit: 25,
  monthLimit: 300,
  deepseekMonthlySpendCapUsd: 5,
} as const;

type Env = Record<string, string | undefined>;

function flag(raw: string | undefined) {
  const value = (raw ?? "").trim().toLowerCase();
  return value === "on" || value === "true" || value === "1" || value === "yes";
}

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

export type TutorExternalSearchConfig =
  | { enabled: false; reason: "disabled" | "invalid"; problems: string[]; domainPolicyVersion: string }
  | {
      enabled: true;
      preferredProvider: "tavily" | "deepseek";
      deepseekFallbackEnabled: boolean;
      tavilyApiKey: string | null;
      deepseekApiKey: string | null;
      deepseekBaseUrl: string;
      maxResults: number;
      timeoutMs: number;
      maxBytes: number;
      cacheTtlHours: number;
      studentDayLimit: number;
      appDayLimit: number;
      monthLimit: number;
      deepseekMonthlySpendCapUsd: number;
      domainPolicyVersion: string;
      allowPaidExtraction: false;
    };

export function parseTutorExternalSearchConfig(env: Env): TutorExternalSearchConfig {
  const domainPolicyVersion = TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION;
  if (Object.keys(env).some((key) => key.startsWith("NEXT_PUBLIC_") && /TAVILY|TUTOR_EXTERNAL|DEEPSEEK/.test(key))) {
    return {
      enabled: false,
      reason: "invalid",
      problems: ["External search settings must never use the NEXT_PUBLIC_ prefix"],
      domainPolicyVersion,
    };
  }

  if (!flag(env.TUTOR_EXTERNAL_SEARCH)) {
    return { enabled: false, reason: "disabled", problems: [], domainPolicyVersion };
  }

  const problems: string[] = [];
  const preferredRaw = (env.TUTOR_EXTERNAL_SEARCH_PROVIDER ?? "tavily").trim().toLowerCase();
  const preferredProvider: "tavily" | "deepseek" = preferredRaw === "deepseek" ? "deepseek" : "tavily";
  if (preferredRaw && preferredRaw !== "tavily" && preferredRaw !== "deepseek") {
    problems.push("TUTOR_EXTERNAL_SEARCH_PROVIDER must be tavily or deepseek");
  }

  const deepseekFallbackEnabled = flag(env.TUTOR_EXTERNAL_DEEPSEEK_FALLBACK);
  const tavilyApiKey = (env.TAVILY_API_KEY ?? "").trim() || null;
  const deepseekApiKey = (env.DEEPSEEK_API_KEY ?? "").trim() || null;
  const deepseekBaseUrl = (env.DEEPSEEK_BASE_URL ?? "").trim() || "https://api.deepseek.com";

  if (preferredProvider === "tavily" && !tavilyApiKey && env.NODE_ENV === "production") {
    problems.push("TAVILY_API_KEY is required when TUTOR_EXTERNAL_SEARCH prefers tavily");
  }
  if ((preferredProvider === "deepseek" || deepseekFallbackEnabled) && !deepseekApiKey && env.NODE_ENV === "production") {
    problems.push("DEEPSEEK_API_KEY is required when DeepSeek search or fallback is enabled");
  }

  let secure = false;
  try {
    secure = new URL(deepseekBaseUrl).protocol === "https:";
  } catch {
    secure = false;
  }
  if (!secure) problems.push("DEEPSEEK_BASE_URL must be an https URL");

  if (problems.length) {
    return { enabled: false, reason: "invalid", problems, domainPolicyVersion };
  }

  return {
    enabled: true,
    preferredProvider,
    deepseekFallbackEnabled,
    tavilyApiKey,
    deepseekApiKey,
    deepseekBaseUrl,
    maxResults: Math.round(number(env, "TUTOR_EXTERNAL_MAX_RESULTS", TUTOR_EXTERNAL_DEFAULTS.maxResults, 1, 3, problems)),
    timeoutMs: Math.round(number(env, "TUTOR_EXTERNAL_TIMEOUT_MS", TUTOR_EXTERNAL_DEFAULTS.timeoutMs, 3000, 15000, problems)),
    maxBytes: Math.round(number(env, "TUTOR_EXTERNAL_MAX_BYTES", TUTOR_EXTERNAL_DEFAULTS.maxBytes, 20_000, 500_000, problems)),
    cacheTtlHours: Math.round(
      number(env, "TUTOR_EXTERNAL_CACHE_TTL_HOURS", TUTOR_EXTERNAL_DEFAULTS.cacheTtlHours, 1, 168, problems),
    ),
    studentDayLimit: Math.round(
      number(env, "TUTOR_EXTERNAL_STUDENT_DAY_LIMIT", TUTOR_EXTERNAL_DEFAULTS.studentDayLimit, 1, 50, problems),
    ),
    appDayLimit: Math.round(number(env, "TUTOR_EXTERNAL_APP_DAY_LIMIT", TUTOR_EXTERNAL_DEFAULTS.appDayLimit, 1, 500, problems)),
    monthLimit: Math.round(number(env, "TUTOR_EXTERNAL_MONTH_LIMIT", TUTOR_EXTERNAL_DEFAULTS.monthLimit, 1, 10_000, problems)),
    deepseekMonthlySpendCapUsd: number(
      env,
      "TUTOR_EXTERNAL_DEEPSEEK_MONTHLY_SPEND_CAP_USD",
      TUTOR_EXTERNAL_DEFAULTS.deepseekMonthlySpendCapUsd,
      0,
      1000,
      problems,
    ),
    domainPolicyVersion,
    allowPaidExtraction: false,
  };
}

export function providerIdsForConfig(config: Extract<TutorExternalSearchConfig, { enabled: true }>): TutorExternalSearchProviderId[] {
  const ids: TutorExternalSearchProviderId[] = [config.preferredProvider];
  if (config.deepseekFallbackEnabled && config.preferredProvider !== "deepseek") ids.push("deepseek");
  return ids;
}
