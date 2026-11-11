"use client";

import { usePathname } from "next/navigation";

import { AppErrorRecovery } from "@/components/feedback/app-error-recovery";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const pathname = usePathname();
  const preferAdminSignIn = Boolean(pathname?.startsWith("/admin"));
  return (
    <main id="main-content" tabIndex={-1}>
      <AppErrorRecovery error={error} reset={reset} preferAdminSignIn={preferAdminSignIn} />
    </main>
  );
}
