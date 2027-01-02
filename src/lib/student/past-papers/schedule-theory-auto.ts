import "server-only";

import { after } from "next/server";

/**
 * Starts marking one submission once the response has been sent, so the student is
 * never kept waiting on the provider. The caller has already confirmed that the
 * signed-in student owns the attempt. Only this attempt's own queued answers are
 * claimed; the scheduled worker picks up anything left over.
 */
export function startTheoryMarking(attemptId: string) {
  after(async () => {
    try {
      const { runTheoryAutoWorker } = await import("@/lib/ai/theory-assessment/auto-server");
      await runTheoryAutoWorker(`submission-${attemptId.slice(0, 8)}`, attemptId);
    } catch {
      console.error("Theory marking could not start for a submission; the scheduled worker will retry it");
    }
  });
}
