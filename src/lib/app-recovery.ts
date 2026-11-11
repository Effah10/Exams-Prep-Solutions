/**
 * Client recovery after a deploy or long-idle tab keeps stale JS chunks.
 * One controlled reload per browser session; never auto-retries mutations.
 */

export type AppRecoveryKind = "chunk" | "session" | "generic";

const RECOVERY_FLAG = "eps.app.recovery.reload";

export function classifyAppRecoveryError(error: unknown): AppRecoveryKind {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const name = error instanceof Error ? error.name : "";
  const blob = `${name} ${message}`.toLowerCase();
  if (
    name === "ChunkLoadError"
    || blob.includes("loading chunk")
    || blob.includes("failed to fetch dynamically imported module")
    || blob.includes("importing a module script failed")
    || blob.includes("css chunk")
  ) {
    return "chunk";
  }
  if (
    blob.includes("auth session missing")
    || blob.includes("invalid refresh token")
    || blob.includes("refresh_token_not_found")
    || blob.includes("jwt expired")
  ) {
    return "session";
  }
  return "generic";
}

/** True when this tab already attempted a controlled recovery reload. */
export function appRecoveryReloadConsumed(): boolean {
  try {
    return sessionStorage.getItem(RECOVERY_FLAG) === "1";
  } catch {
    return false;
  }
}

export function markAppRecoveryReload() {
  try {
    sessionStorage.setItem(RECOVERY_FLAG, "1");
  } catch {
    /* private mode */
  }
}

export function clearAppRecoveryReload() {
  try {
    sessionStorage.removeItem(RECOVERY_FLAG);
  } catch {
    /* private mode */
  }
}

/**
 * Single controlled navigation to the latest build. Refuses a second attempt
 * in the same tab session to avoid reload loops.
 */
export function recoverOutdatedApplication(href?: string): { ok: true } | { ok: false; reason: "loop" } {
  if (appRecoveryReloadConsumed()) return { ok: false, reason: "loop" };
  markAppRecoveryReload();
  const target = href && href.startsWith("/") ? href : typeof window !== "undefined" ? window.location.href : "/";
  if (typeof window !== "undefined") {
    window.location.assign(target);
  }
  return { ok: true };
}
