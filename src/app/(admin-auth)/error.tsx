"use client";

import { AppErrorRecovery } from "@/components/feedback/app-error-recovery";

export default function AdminAuthError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="main-content" tabIndex={-1}>
      <AppErrorRecovery error={error} reset={reset} preferAdminSignIn />
    </main>
  );
}
