"use client";

import { useMemo } from "react";
import { useSearchParams } from "next/navigation";

import { AppErrorRecovery } from "@/components/feedback/app-error-recovery";

export function AdminRecoveryFixtureClient() {
  const params = useSearchParams();
  const kind = params.get("kind") ?? "chunk";
  const error = useMemo(() => {
    if (kind === "session") {
      const err = new Error("JWT expired");
      err.name = "AuthSessionMissingError";
      return err;
    }
    if (kind === "generic") return new Error("Something broke");
    const err = new Error("Loading chunk 17 failed");
    err.name = "ChunkLoadError";
    return err;
  }, [kind]);

  return (
    <AppErrorRecovery
      error={error}
      reset={() => window.location.assign("/dev/admin-recovery?kind=generic")}
      preferAdminSignIn
    />
  );
}
