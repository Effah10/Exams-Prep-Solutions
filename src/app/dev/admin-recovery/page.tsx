import { notFound } from "next/navigation";
import { Suspense } from "react";

import { allowDevFixtures } from "@/app/dev/_fixtures/admin";
import { AdminRecoveryFixtureClient } from "@/app/dev/admin-recovery/recovery-client";

/**
 * Fixture only: preview controlled recovery UI after deploy / session loss.
 * /dev/admin-recovery?kind=chunk|session|generic
 */
export default function AdminRecoveryFixturePage() {
  if (!allowDevFixtures()) notFound();
  return (
    <Suspense fallback={null}>
      <AdminRecoveryFixtureClient />
    </Suspense>
  );
}
