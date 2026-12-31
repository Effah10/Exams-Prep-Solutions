import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { parseFrozenAutoGuide } from "./auto-guide.ts";
import { parseTheoryAutoConfig } from "./auto-config.ts";
import { getTheoryAiConfig } from "./server.ts";
import { createAutoFakeProvider, processAutoJobs, type AutoJobStore, type ClaimedAutoJob } from "./auto-worker.ts";
import { createDeepSeekProvider } from "./providers/deepseek.ts";
import type { TheoryAssessmentProvider } from "./types.ts";

function providerFor(): TheoryAssessmentProvider | null {
  const config = getTheoryAiConfig();
  if (!config.enabled) return null;
  if (config.provider === "deepseek") return createDeepSeekProvider({ apiKey: config.apiKey, model: config.model, baseUrl: config.baseUrl });
  const mode = config.fakeOutcome === "timeout" ? "timeout" : config.fakeOutcome === "malformed" || config.fakeOutcome === "above_maximum" ? "invalid" : "ok";
  return createAutoFakeProvider(mode);
}

function store(): AutoJobStore {
  const admin = createSupabaseAdminClient();
  return {
    async claim(worker, limit) {
      const { data, error } = await admin.rpc("theory_auto_claim_jobs_v2", { p_worker: worker, p_limit: limit });
      if (error) throw new Error(error.message);
      const rows = Array.isArray(data) ? data : [];
      return rows.flatMap((item): ClaimedAutoJob[] => {
        if (!item || typeof item !== "object") return [];
        const row = item as Record<string, unknown>;
        const snapshot = row.snapshot && typeof row.snapshot === "object" ? row.snapshot as Record<string, unknown> : {};
        const guide = parseFrozenAutoGuide(snapshot.guide);
        const frozen = snapshot.questionSnapshot && typeof snapshot.questionSnapshot === "object"
          ? snapshot.questionSnapshot as Record<string, unknown> : null;
        const question = typeof frozen?.questionText === "string" ? {
          text: frozen.questionText.slice(0, 12000),
          parts: (Array.isArray(frozen.nodes) ? frozen.nodes : []).slice(0, 60).flatMap((node) =>
            node && typeof node.key === "string" && typeof node.prompt === "string"
              ? [{ key: node.key, prompt: node.prompt.slice(0, 2000) }] : []),
        } : undefined;
        if (typeof row.id !== "string" || typeof row.operationId !== "string") return [];
        return [{
          id: row.id,
          operationId: row.operationId,
          snapshot: {
            guide,
            question,
            passage: typeof snapshot.passage === "string" ? snapshot.passage.slice(0,16000) : undefined,
            passageTooLong: snapshot.passageTooLong === true,
            academicContext: Array.isArray(snapshot.academicContext) ? snapshot.academicContext.slice(0,2).flatMap(item =>
              item && typeof item.title === "string" && typeof item.text === "string"
                ? [{ title:item.title.slice(0,200), text:item.text.slice(0,1000) }] : []) : undefined,
            responses: snapshot.responses && typeof snapshot.responses === "object" ? snapshot.responses as ClaimedAutoJob["snapshot"]["responses"] : {},
          },
        }];
      });
    },
    async dispatch(jobId, operationId, worker, provider, model) {
      const { data, error } = await admin.rpc("theory_auto_mark_dispatched", {
        p_job_id: jobId,
        p_operation_id: operationId,
        p_worker: worker,
        p_provider: provider,
        p_model: model,
      });
      if (error) return { ok: false, code: error.message };
      const body = data as { ok?: boolean; code?: string } | null;
      return { ok: body?.ok === true, code: body?.code };
    },
    async complete(jobId, operationId, outcome) {
      const { data, error } = await admin.rpc("theory_auto_complete_job", { p_job_id: jobId, p_operation_id: operationId, p_outcome: outcome });
      if (error) return { ok: false, code: error.message };
      const body = data as { ok?: boolean; code?: string } | null;
      return { ok: body?.ok === true, code: body?.code };
    },
    async release(jobId, operationId, worker) {
      await admin.rpc("theory_auto_release_lease", { p_job_id: jobId, p_operation_id: operationId, p_worker: worker });
    },
  };
}

export async function runTheoryAutoWorker(workerId: string) {
  const auto = parseTheoryAutoConfig(process.env);
  const theory = getTheoryAiConfig();
  if (!auto.rollout || !theory.enabled) {
    return { claimed: 0, providerCalls: 0, dailyCapHits: 0, enabled: false as const };
  }
  const admin = createSupabaseAdminClient();
  await admin.rpc("theory_auto_set_runtime", { p_daily_cap: auto.dailyCap });
  return processAutoJobs({
    store: store(),
    provider: providerFor(),
    rollout: true,
    workerId,
    limit: auto.batchLimit,
    concurrency: auto.concurrency,
    budgetMs: auto.requestBudgetMs,
    timeoutMs: theory.timeoutMs,
    maxOutputTokens: theory.maxOutputTokens,
  });
}
