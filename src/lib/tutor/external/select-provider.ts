/**
 * Prefer Tavily while its free allowance is available. DeepSeek fallback stays
 * disabled until explicitly enabled after quality testing. Shared app budgets
 * apply across both providers and are never bypassed by switching.
 */

import type { TutorExternalSearchConfig } from "./config.ts";
import { utcMonthKey } from "./memory-store.ts";
import type { TutorExternalProviderQuotaStore, TutorExternalSearchProvider, TutorExternalSearchProviderId } from "./types.ts";

async function deepseekAllowed(
  config: Extract<TutorExternalSearchConfig, { enabled: true }>,
  quota: TutorExternalProviderQuotaStore,
  provider: TutorExternalSearchProvider | undefined,
): Promise<{ provider: TutorExternalSearchProvider; id: "deepseek" } | null> {
  if (!provider) return null;
  const spent = await quota.spendUsd("deepseek", utcMonthKey());
  if (spent >= config.deepseekMonthlySpendCapUsd) return null;
  return { provider, id: "deepseek" };
}

export async function selectExternalSearchProvider(input: {
  config: Extract<TutorExternalSearchConfig, { enabled: true }>;
  providers: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>>;
  quota: TutorExternalProviderQuotaStore;
}): Promise<{ provider: TutorExternalSearchProvider; id: TutorExternalSearchProviderId } | { error: "no_provider" }> {
  const preferred = input.config.preferredProvider;
  const preferredImpl = input.providers[preferred];
  if (preferred === "tavily" && preferredImpl) {
    const exhausted = await input.quota.isFreeExhausted("tavily");
    if (!exhausted) return { provider: preferredImpl, id: "tavily" };
    if (input.config.deepseekFallbackEnabled) {
      const fallback = await deepseekAllowed(input.config, input.quota, input.providers.deepseek);
      if (fallback) return fallback;
    }
    return { error: "no_provider" };
  }
  if (preferred === "deepseek" && preferredImpl) {
    const allowed = await deepseekAllowed(input.config, input.quota, preferredImpl);
    if (allowed) return allowed;
    return { error: "no_provider" };
  }
  if (preferredImpl) return { provider: preferredImpl, id: preferred };
  if (input.config.deepseekFallbackEnabled) {
    const fallback = await deepseekAllowed(input.config, input.quota, input.providers.deepseek);
    if (fallback) return fallback;
  }
  return { error: "no_provider" };
}
