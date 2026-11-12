"use client";

import type { ProgressNewResult } from "@/lib/student/results/progress-notifications";

/**
 * @deprecated Visit-ack cleared the Progress badge without opening results.
 * Unread now follows viewed_at; keep this stub so old imports compile until removed.
 */
export function ProgressResultsAck(_props: { results: ProgressNewResult[] }) {
  return null;
}
