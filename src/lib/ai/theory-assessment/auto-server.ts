import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { parseFrozenAutoGuide } from "./auto-guide.ts";
import { parseTheoryAutoConfig } from "./auto-config.ts";
import { parseAutoQuestion } from "./auto-prompt.ts";
import { getTheoryAiConfig } from "./server.ts";
import { createAutoFakeProvider, processAutoJobs, type AutoJobStore, type AutoRunReport, type ClaimedAutoJob } from "./auto-worker.ts";
import { createDeepSeekProvider } from "./providers/deepseek.ts";
import type { TheoryAssessmentProvider } from "./types.ts";

/** The configured provider for automatic marking, or null when it is switched off. */
export function theoryProvider(): TheoryAssessmentProvider | null {
  const config = getTheoryAiConfig();
  if (!config.enabled) return null;
  if (config.provider === "deepseek") return createDeepSeekProvider({ apiKey: config.apiKey, model: config.model, baseUrl: config.baseUrl });
  const outcome = config.fakeOutcome;
  if (outcome === "timeout" || outcome === "rate_limited" || outcome === "insufficient_balance") return createAutoFakeProvider(outcome);
  return createAutoFakeProvider(outcome === "malformed" || outcome === "above_maximum" ? "invalid" : "ok");
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function parseJob(item: unknown): ClaimedAutoJob | null {
  const row = record(item);
  if (typeof row.id !== "string" || typeof row.operationId !== "string") return null;
  const snapshot = record(row.snapshot);
  const context = record(snapshot.context);
  return {
    id: row.id,
    operationId: row.operationId,
    dispatchCount: typeof row.dispatchCount === "number" ? row.dispatchCount : 0,
    snapshot: {
      guide: parseFrozenAutoGuide(snapshot.guide),
      question: parseAutoQuestion(snapshot.questionSnapshot),
      passage: typeof snapshot.passage === "string" ? snapshot.passage.slice(0, 60_000) : undefined,
      passageTooLong: snapshot.passageTooLong === true,
      context: {
        subject: typeof context.subject === "string" ? context.subject : undefined,
        examination: typeof context.examination === "string" ? context.examination : undefined,
        year: typeof context.year === "number" ? context.year : undefined,
      },
      academicContext: Array.isArray(snapshot.academicContext) ? snapshot.academicContext.slice(0, 2).flatMap((entry) =>
        entry && typeof entry.title === "string" && typeof entry.text === "string"
          ? [{ title: entry.title.slice(0, 200), text: entry.text.slice(0, 1000) }] : []) : undefined,
      responses: record(snapshot.responses) as ClaimedAutoJob["snapshot"]["responses"],
    },
  };
}

function store(attemptId: string | null): AutoJobStore {
  const admin = createSupabaseAdminClient();
  const answer = (data: unknown, error: { message: string } | null) => {
    if (error) return { ok: false, code: error.message };
    const body = record(data);
    return { ok: body.ok === true, code: typeof body.code === "string" ? body.code : undefined };
  };
  return {
    async claim(worker, limit) {
      const { data, error } = await admin.rpc("theory_auto_claim_jobs_v3", { p_worker: worker, p_limit: limit, p_attempt_id: attemptId });
      if (error) throw new Error(error.message);
      return (Array.isArray(data) ? data : []).flatMap((item) => parseJob(item) ?? []);
    },
    async dispatch(jobId, operationId, worker, provider, model) {
      const { data, error } = await admin.rpc("theory_auto_mark_dispatched", {
        p_job_id: jobId,
        p_operation_id: operationId,
        p_worker: worker,
        p_provider: provider,
        p_model: model,
      });
      return answer(data, error);
    },
    async complete(jobId, operationId, outcome) {
      const { data, error } = await admin.rpc("theory_auto_finish_job", { p_job_id: jobId, p_operation_id: operationId, p_outcome: outcome });
      return answer(data, error);
    },
    async release(jobId, operationId, worker) {
      await admin.rpc("theory_auto_release_lease", { p_job_id: jobId, p_operation_id: operationId, p_worker: worker });
    },
  };
}

/** One bounded pass over the queue, or over one submission when attemptId is given. */
export async function runTheoryAutoWorker(workerId: string, attemptId: string | null = null): Promise<AutoRunReport> {
  const auto = parseTheoryAutoConfig(process.env);
  if (!auto.rollout) return { claimed: 0, marked: 0, providerCalls: 0, dailyCapHits: 0, failures: {}, enabled: false };
  await createSupabaseAdminClient().rpc("theory_auto_set_runtime", { p_daily_cap: auto.dailyCap });
  const report = await processAutoJobs({
    store: store(attemptId),
    provider: theoryProvider(),
    rollout: true,
    workerId,
    limit: auto.batchLimit,
    concurrency: auto.concurrency,
    budgetMs: auto.requestBudgetMs,
    timeoutMs: auto.timeoutMs,
  });
  if (report.dailyCapHits > 0) report.failures.daily_cap = report.dailyCapHits;
  if (Object.keys(report.failures).length > 0) {
    console.error("Theory marking pass had failures", { marked: report.marked, providerCalls: report.providerCalls, failures: report.failures });
  }
  return report;
}
