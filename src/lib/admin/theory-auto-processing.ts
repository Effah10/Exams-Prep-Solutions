/** Public processing status for admins. Never includes secrets or Hostinger ops copy. */

import { parseTheoryAutoConfig } from "../ai/theory-assessment/auto-config.ts";

export type TheoryAutoProcessingStatus = {
  /** True only when THEORY_AUTO_MARKING=on and the theory provider is ready. */
  processingEnabled: boolean;
  markingSwitchOn: boolean;
  providerReady: boolean;
  workerSecretConfigured: boolean;
};

export type TheoryAutoDisplayStatus = "active" | "paused" | "setup_required";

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
 * Compact badge for ordinary admin screens.
 * Active = server processing on. Paused = processing off but guides may exist.
 * Setup required = at least one question still needs bank enable / guide setup.
 */
export function theoryAutoDisplayStatus(
  processing: TheoryAutoProcessingStatus,
  options: { setupRequired?: boolean } = {},
): TheoryAutoDisplayStatus {
  if (options.setupRequired) return "setup_required";
  return processing.processingEnabled ? "active" : "paused";
}
