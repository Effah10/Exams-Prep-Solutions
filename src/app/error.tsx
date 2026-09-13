"use client";

import { ErrorState } from "@/components/feedback/error-state";

export default function Error({
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main-content" tabIndex={-1}>
      <ErrorState onRetry={reset} />
    </main>
  );
}
