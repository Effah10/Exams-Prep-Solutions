"use client";

import { useEffect, useRef } from "react";

import { useStudentResultsUnread } from "@/components/student/results/results-unread-provider";
import { acknowledgeProgressResultsAction } from "@/lib/student/results/acknowledge-actions";
import type { ProgressNewResult } from "@/lib/student/results/progress-notifications";

/**
 * Headless Progress visit ack: clears the sidebar badge for the notification set
 * loaded on this visit. Does not mark results opened (history dots stay).
 */
export function ProgressResultsAck({ results }: { results: ProgressNewResult[] }) {
  const { setCount, refresh } = useStudentResultsUnread();
  const acknowledged = useRef(false);

  useEffect(() => {
    if (acknowledged.current || results.length === 0) return;
    acknowledged.current = true;
    const ids = results.map((item) => item.attemptId);
    void acknowledgeProgressResultsAction(ids).then((result) => {
      if (!result.ok) {
        refresh();
        return;
      }
      setCount(result.remaining);
    });
  }, [refresh, results, setCount]);

  return null;
}
