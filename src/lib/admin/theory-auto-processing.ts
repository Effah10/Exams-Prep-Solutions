/** Public processing status for admins. Never includes secrets or Hostinger ops copy. */

import { parseTheoryAutoConfig } from "../ai/theory-assessment/auto-config.ts";
import { theoryAutoProcessingBadge, type TheoryAutoProcessingBadge } from "./theory-auto-preview.ts";

export type TheoryAutoProcessingStatus = {
  /** True only when THEORY_AUTO_MARKING=on and the theory provider is ready. */
  processingEnabled: boolean;
  markingSwitchOn: boolean;
  providerReady: boolean;
  workerSecretConfigured: boolean;
};

/** @deprecated Prefer theoryAutoProcessingBadge — setup_required is guide readiness, not processing. */
export type TheoryAutoDisplayStatus = "active" | "paused" | "setup_required" | "unavailable";

/** Safe summary of server automatic-marking processing. No env values are returned. */
export function theoryAutoProcessingStatus(env: Record<string, string | undefined> = process.env): TheoryAutoProcessingStatus {
  const config = parseTheoryAutoConfig(env);
  const markingSwitchOn = env.THEORY_AUTO_MARKING?.trim() === "on";
  return {
    processingEnabled: config.rollout,
    markingSwitchOn,
    providerReady: config.providerReady,
    workerSecretConfigured: Boolean(config.workerSecret),
  };
}

/**
 * Compact processing badge for ordinary admin screens.
 * Active = server processing on.
 * Paused = THEORY_AUTO_MARKING is not on.
 * Unavailable = switch on but the theory provider is not ready.
 * Guide readiness must be shown separately — never override this badge.
 */
export function theoryAutoDisplayStatus(
  processing: TheoryAutoProcessingStatus,
  // Kept for call-site compatibility; guide readiness is shown separately in the banner.
  options?: { setupRequired?: boolean },
): TheoryAutoProcessingBadge {
  void options;
  return theoryAutoProcessingBadge(processing);
}

export type { TheoryAutoProcessingBadge };
