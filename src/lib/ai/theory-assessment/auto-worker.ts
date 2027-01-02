import { parseFrozenAutoGuide, type AutoGuide } from "./auto-guide.ts";
import {
  AUTO_SYSTEM,
  answerForPart,
  answerText,
  autoOutputTokens,
  blankAutoResult,
  buildAutoPrompt,
  parseModelJson,
  validateAutoOutput,
  type AutoQuestionContext,
  type AutoResponses,
} from "./auto-prompt.ts";
import { retryTheoryAiCompletion } from "./run-policy.ts";
import type { ProviderErrorCode, ProviderResponse, TheoryAssessmentProvider } from "./types.ts";

/** The provider answered, so nothing is still running on its side. */
const CONFIRMED = new Set<ProviderErrorCode>(["authentication", "bad_request", "rate_limited", "insufficient_balance", "content_filtered", "empty_output", "truncated"]);

export type ClaimedAutoJob = {
  id: string;
  operationId: string;
  /** Provider calls already made for this answer. */
  dispatchCount?: number;
  snapshot: {
    guide: AutoGuide | null;
    passage?: string;
    academicContext?: Array<{ title: string; text: string }>;
    context?: { subject?: string; examination?: string; year?: number };
    passageTooLong?: boolean;
    question?: AutoQuestionContext;
    responses: AutoResponses;
  };
};

export type AutoJobStore = {
  claim(worker: string, limit: number): Promise<ClaimedAutoJob[]>;
  dispatch(jobId: string, operationId: string, worker: string, provider: string, model: string): Promise<{ ok: boolean; code?: string }>;
  complete(jobId: string, operationId: string, outcome: Record<string, unknown>): Promise<{ ok: boolean; code?: string }>;
  release(jobId: string, operationId: string, worker: string): Promise<void>;
};

function stems(value: string) {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length >= 4);
}

const FAKE_USAGE = { inputTokens: 1, outputTokens: 1, cachedInputTokens: 0 };

/** Development stand-in. It compares words with the criterion or reference and never calls a network. */
export function createAutoFakeProvider(mode: "ok" | "timeout" | "invalid" | "rate_limited" | "insufficient_balance" = "ok"): TheoryAssessmentProvider {
  return {
    id: "fake",
    model: "fake-theory-auto",
    async assess(request): Promise<ProviderResponse> {
      if (mode === "timeout" || mode === "rate_limited" || mode === "insufficient_balance") {
        return { ok: false, error: mode, usage: null, detail: `synthetic ${mode}` };
      }
      const body = JSON.parse(request.user) as {
        partKeys: string[];
        marks: Array<{ id: string; partKey: string; maximum: number; criterion?: string; alternatives?: string[] }>;
        reference: { text?: string };
        studentAnswers: Array<{ key: string; text: string }>;
      };
      if (mode === "invalid") return { ok: true, content: JSON.stringify({ parts: [{ key: "invented", marks: [{ id: "invented", awarded: 99 }] }] }), usage: FAKE_USAGE };
      let total = 0;
      const parts = body.partKeys.map((key) => {
        const answer = answerForPart(Object.fromEntries(body.studentAnswers.map((item) => [item.key, item.text])), key).toLowerCase();
        const marks = body.marks.filter((item) => item.partKey === key).map((item) => {
          const words = stems(item.criterion ?? body.reference.text ?? "");
          const hits = words.filter((word) => answer.includes(word)).length;
          const ratio = item.criterion ? Number(hits > 0) : words.length ? Math.min(1, (hits / words.length) * 1.5) : Math.min(1, stems(answer).length / 40);
          const awarded = Math.floor(ratio * item.maximum * 2) / 2;
          total += awarded;
          return { id: item.id, awarded };
        });
        return {
          key,
          feedback: "Synthetic feedback about this part of the answer.",
          mistakes: "Synthetic note about what was missing.",
          improvement: "Synthetic advice for next time.",
          correctAnswer: "Synthetic correct answer.",
          marks,
        };
      });
      return {
        ok: true,
        content: JSON.stringify({
          parts,
          summary: total > 0 ? "Synthetic feedback about the answer." : "This answer does not show the ideas needed for the question, so no marks were awarded.",
          strengths: total > 0 ? ["Synthetic strength."] : [],
          improvements: ["Synthetic improvement."],
          aspects: [],
          exampleAnswer: null,
          confidence: "high",
          referenceConflict: false,
        }),
        usage: FAKE_USAGE,
      };
    },
  };
}

async function save(store: AutoJobStore, job: ClaimedAutoJob, outcome: Record<string, unknown>) {
  const saved = await retryTheoryAiCompletion(async () => {
    try {
      const result = await store.complete(job.id, job.operationId, outcome);
      return result.ok ? { ok: true as const, value: result } : { ok: false as const, message: result.code ?? "save_failed" };
    } catch (error) {
      return { ok: false as const, message: error instanceof Error ? error.message : "save_failed" };
    }
  });
  return saved.ok;
}

export type AutoRunReport = {
  claimed: number;
  marked: number;
  providerCalls: number;
  dailyCapHits: number;
  /** Counts by reason. Safe to log: no answers, names or credentials. */
  failures: Record<string, number>;
  enabled: boolean;
};

/**
 * Claims queued answers in batches until none are left or the time budget is used.
 * A provider call starts only after its dispatch is stored, and one stored dispatch
 * is one call. Retries are decided by the database, which counts and spaces them.
 */
export async function processAutoJobs(input: {
  store: AutoJobStore;
  provider: TheoryAssessmentProvider | null;
  rollout: boolean;
  workerId: string;
  limit: number;
  concurrency: number;
  budgetMs: number;
  timeoutMs: number;
}): Promise<AutoRunReport> {
  const report: AutoRunReport = { claimed: 0, marked: 0, providerCalls: 0, dailyCapHits: 0, failures: {}, enabled: false };
  if (!input.rollout || !input.provider) return report;
  report.enabled = true;
  const { store, provider } = input;
  const started = Date.now();
  const outOfTime = () => Date.now() - started + input.timeoutMs > input.budgetMs;
  let stop = false;

  async function fail(job: ClaimedAutoJob, kind: "needs_review" | "unknown" | "confirmed_failure", reason: string, usage: unknown = null) {
    report.failures[reason] = (report.failures[reason] ?? 0) + 1;
    await save(store, job, { kind, reason, usage });
  }

  async function one(job: ClaimedAutoJob) {
    const { snapshot } = job;
    const guide = snapshot.guide && parseFrozenAutoGuide(snapshot.guide);
    if (!guide) return fail(job, "needs_review", "missing_or_unapproved_guide");
    if (!answerText(snapshot.responses)) {
      if (await save(store, job, { kind: "successful", providerCalled: false, result: blankAutoResult(guide) })) report.marked += 1;
      return;
    }
    // Older jobs froze no question text; an approved guide is still enough to mark them.
    if (snapshot.passageTooLong || (guide.referenceSource && !snapshot.question?.text.trim())) {
      return fail(job, "needs_review", "missing_question_context");
    }
    if (stop || outOfTime()) {
      stop = true;
      await store.release(job.id, job.operationId, input.workerId);
      return;
    }
    const dispatched = await store.dispatch(job.id, job.operationId, input.workerId, provider!.id, provider!.model);
    if (!dispatched.ok) {
      if (dispatched.code === "daily_cap") {
        report.dailyCapHits += 1;
        stop = true;
      }
      return;
    }
    const retry = (job.dispatchCount ?? 0) > 0;
    const prompt = buildAutoPrompt({ ...snapshot, guide, retry });
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);
    let response: ProviderResponse;
    try {
      report.providerCalls += 1;
      response = await provider!.assess({
        system: AUTO_SYSTEM,
        user: prompt.user,
        maxOutputTokens: Math.min(8000, Math.round(autoOutputTokens(guide) * (retry ? 1.6 : 1))),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
    const usage = response.usage ? { ...response.usage } : null;
    if (!response.ok) {
      // Every other answer would fail the same way, so the rest of this pass is not sent.
      if (response.error === "authentication" || response.error === "insufficient_balance") stop = true;
      const name = response.error.startsWith("provider_") ? response.error : `provider_${response.error}`;
      return fail(job, CONFIRMED.has(response.error) ? "confirmed_failure" : "unknown", name, usage);
    }
    const checked = validateAutoOutput(guide, parseModelJson(response.content), snapshot.responses);
    if (!checked.ok) return fail(job, "needs_review", checked.reason, usage);
    const saved = await save(store, job, {
      kind: "successful",
      providerCalled: true,
      result: checked.result,
      detail: checked.detail,
      flags: [...new Set([...prompt.flags, ...checked.flags])],
      usage,
    });
    if (saved) report.marked += 1;
  }

  while (!stop) {
    const jobs = await store.claim(input.workerId, input.limit);
    report.claimed += jobs.length;
    const queue = [...jobs];
    await Promise.all(Array.from({ length: Math.min(input.concurrency, queue.length) }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) {
        try {
          await one(job);
        } catch {
          await fail(job, "unknown", "worker_failure");
        }
      }
    }));
    if (jobs.length < input.limit || outOfTime()) break;
  }
  return report;
}
