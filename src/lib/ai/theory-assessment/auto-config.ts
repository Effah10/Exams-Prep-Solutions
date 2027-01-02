import { parseTheoryAiConfig } from "./config.ts";

export const THEORY_AUTO_BATCH_LIMIT = 24;
export const THEORY_AUTO_BATCH_MAX = 40;
export const THEORY_AUTO_CONCURRENCY = 12;
export const THEORY_AUTO_CONCURRENCY_MAX = 32;
/** One pass may run this long. Leases last three minutes, so a pass always ends inside its lease. */
export const THEORY_AUTO_REQUEST_BUDGET_MS = 110_000;
export const THEORY_AUTO_TIMEOUT_MS = 60_000;
export const THEORY_AUTO_DAILY_CAP_MAX = 100_000;

type Env = Record<string, string | undefined>;

export type TheoryAutoConfig = {
  rollout: boolean;
  providerReady: boolean;
  provider: "deepseek" | "fake" | "off";
  dailyCap: number | null;
  workerSecret: string | null;
  batchLimit: number;
  concurrency: number;
  requestBudgetMs: number;
  timeoutMs: number;
};

function boundedInteger(raw: string | undefined, fallback: number, min: number, max: number) {
  if (!raw?.trim()) return fallback;
  const value = Number(raw);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

/** Automatic marking stays off unless THEORY_AUTO_MARKING=on. The tutor switch is ignored. */
export function parseTheoryAutoConfig(env: Env): TheoryAutoConfig {
  const rollout = env.THEORY_AUTO_MARKING?.trim() === "on";
  const provider = parseTheoryAiConfig(env);
  const rawCap = env.THEORY_AUTO_DAILY_CAP?.trim();
  let dailyCap: number | null = null;
  if (rawCap) {
    const value = Number(rawCap);
    dailyCap = Number.isInteger(value) && value >= 0 && value <= THEORY_AUTO_DAILY_CAP_MAX ? value : 0;
  }
  const secret = env.THEORY_AUTO_MARK_SECRET?.trim() || null;
  return {
    rollout: rollout && provider.enabled,
    providerReady: provider.enabled,
    provider: provider.enabled ? provider.provider : "off",
    dailyCap,
    workerSecret: secret,
    batchLimit: boundedInteger(env.THEORY_AUTO_BATCH_LIMIT, THEORY_AUTO_BATCH_LIMIT, 1, THEORY_AUTO_BATCH_MAX),
    concurrency: boundedInteger(env.THEORY_AUTO_CONCURRENCY, THEORY_AUTO_CONCURRENCY, 1, THEORY_AUTO_CONCURRENCY_MAX),
    requestBudgetMs: boundedInteger(env.THEORY_AUTO_REQUEST_BUDGET_MS, THEORY_AUTO_REQUEST_BUDGET_MS, 5000, 170_000),
    timeoutMs: boundedInteger(env.THEORY_AUTO_TIMEOUT_MS, THEORY_AUTO_TIMEOUT_MS, 5000, 120_000),
  };
}

/**
 * Wait before the student page checks progress again: quick at first, slower for long
 * waits, and null once two hours have passed. Returning to the tab starts it again.
 */
export function theoryAutoPollDelay(elapsedMs: number, inFlight: boolean): number | null {
  if (elapsedMs > 2 * 60 * 60_000) return null;
  if (!inFlight) return 30_000;
  if (elapsedMs < 45_000) return 2500;
  return elapsedMs < 180_000 ? 6000 : 20_000;
}
