/** Public processing status for admins. Never includes secrets. */

import { parseTheoryAutoConfig } from "../ai/theory-assessment/auto-config.ts";

export type TheoryAutoProcessingStatus = {
  /** True only when THEORY_AUTO_MARKING=on and the theory provider is ready. */
  processingEnabled: boolean;
  markingSwitchOn: boolean;
  providerReady: boolean;
  workerSecretConfigured: boolean;
};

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
