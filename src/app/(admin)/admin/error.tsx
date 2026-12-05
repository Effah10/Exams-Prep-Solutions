"use client";

import { AdminErrorRecovery } from "@/components/admin/admin-error-recovery";

export default function AdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return <AdminErrorRecovery error={error} reset={reset} />;
}
