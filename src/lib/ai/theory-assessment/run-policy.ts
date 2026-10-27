import type { PipelineOutcome } from "./pipeline.ts";

/**
 * A timeout means the provider may already have accepted the request.
 * The run stays pending, so a later click does not start another paid call.
 * A known provider response is stored, and that store can be retried.
 */
export function theoryAiPersistsOutcome(outcome: PipelineOutcome) {
  return !(outcome.providerCalled && outcome.errorCode === "timeout");
}

export function theoryAiBeginAllowsProvider(beginFailed: boolean) {
  return !beginFailed;
}

export function theoryAiCompletionCanRetry(message: string | null | undefined) {
  const value = message ?? "";
  return !value.includes("AI_RUN_INVALID") && !value.includes("AI_RUN_NOT_FOUND") && !value.includes("AI_RUN_NOT_PENDING");
}

export async function retryTheoryAiCompletion<T>(
  write: () => Promise<{ ok: true; value: T } | { ok: false; message: string }>,
  attempts = 3,
): Promise<{ ok: true; value: T } | { ok: false; message: string }> {
  let last: { ok: false; message: string } = { ok: false, message: "" };
  const times = Math.max(1, attempts);
  for (let attempt = 0; attempt < times; attempt += 1) {
    const result = await write();
    if (result.ok) return result;
    last = result;
    if (!theoryAiCompletionCanRetry(result.message)) return result;
  }
  return last;
}
