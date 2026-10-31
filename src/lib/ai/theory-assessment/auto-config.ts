import { parseTheoryAiConfig } from "./config.ts";

export const THEORY_AUTO_POLL_MS = 8000;
/** Longer window so a fresh theory submission can reach release without admin clicks. */
export const THEORY_AUTO_POLL_LIMIT = 30;
/** Admin Mark paper live progress: shorter interval, longer overall window. */
export const THEORY_MARK_PAPER_POLL_MS = 3000;
export const THEORY_MARK_PAPER_POLL_LIMIT = 40;
/** Bounded rechecks while answers are complete but release has not landed. */
export const THEORY_MARK_PAPER_FINISHING_LIMIT = 8;
/** Admin submissions list refresh while work is in flight. */
export const THEORY_MARKING_QUEUE_POLL_MS = 5000;
export const THEORY_AUTO_BATCH_LIMIT = 20;
export const THEORY_AUTO_BATCH_MAX = 40;
export const THEORY_AUTO_CONCURRENCY = 4;
export const THEORY_AUTO_REQUEST_BUDGET_MS = 45_000;

/**
 * The existing six-run cap counts theory_ai_marking_runs rows for one
 * attempt_question_id. That id is one student's submitted answer, not the
 * shared question. Automatic marking does not use the cap.
 */
export const THEORY_AI_RUN_CAP_KEY = "attempt_question_id";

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
    dailyCap = Number.isInteger(value) && value >= 0 && value <= 10000 ? value : 0;
  }
  const secret = env.THEORY_AUTO_MARK_SECRET?.trim() || null;
  return {
    rollout: rollout && provider.enabled,
    providerReady: provider.enabled,
    provider: provider.enabled ? provider.provider : "off",
    dailyCap,
    workerSecret: secret,
    batchLimit: boundedInteger(env.THEORY_AUTO_BATCH_LIMIT, THEORY_AUTO_BATCH_LIMIT, 1, THEORY_AUTO_BATCH_MAX),
    concurrency: boundedInteger(env.THEORY_AUTO_CONCURRENCY, THEORY_AUTO_CONCURRENCY, 1, THEORY_AUTO_CONCURRENCY),
    requestBudgetMs: boundedInteger(env.THEORY_AUTO_REQUEST_BUDGET_MS, THEORY_AUTO_REQUEST_BUDGET_MS, 5000, 55000),
  };
}

/**
 * Queue drain from a measured per-answer time, a bounded batch and a one-minute
 * schedule. This is not a DeepSeek latency and it is not a hosting capacity test.
 */
export function theoryAutoDrainEstimate(input: {
  answers: number;
  perJobMs: number;
  concurrency: number;
  batch: number;
  budgetMs: number;
  intervalMs: number;
}) {
  const perJob = Math.max(input.perJobMs, 0.01);
  const fitting = Math.max(input.concurrency, Math.floor(input.budgetMs / perJob) * input.concurrency);
  const jobsPerRequest = Math.min(input.batch, fitting);
  const requests = Math.ceil(input.answers / Math.max(jobsPerRequest, 1));
  return { jobsPerRequest, requests, minutes: (requests * input.intervalMs) / 60_000 };
}

export function theoryAutoPoll(input: { phase: string | null; inFlight: boolean; hidden: boolean; polls: number }) {
  return Boolean(input.phase && input.inFlight && !input.hidden && input.polls < THEORY_AUTO_POLL_LIMIT);
}
