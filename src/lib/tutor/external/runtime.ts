/**
 * Builds Stage B2 external-search dependencies for the student ask path.
 * Search stays off unless config.enabled.
 * Real student path uses migration 076 Supabase stores — never process-local budgets.
 */

import "server-only";

import { createSupabaseAdminClient } from "@/lib/supabase/admin";

import { parseTutorExternalSearchConfig } from "./config.ts";
import {
  createMemoryExternalCacheStore,
  createMemoryProviderQuotaStore,
} from "./memory-store.ts";
import { createDeepSeekSearchProvider } from "./providers/deepseek-search.ts";
import { createTavilySearchProvider } from "./providers/tavily.ts";
import type { TutorExternalRuntime } from "./runtime-types.ts";
import { createTutorExternalPersistentStores } from "./supabase-store.ts";
import type { TutorExternalBudgetStore, TutorExternalSearchProvider, TutorExternalSearchProviderId } from "./types.ts";

export type { TutorExternalRuntime } from "./runtime-types.ts";

function providersFor(
  config: TutorExternalRuntime["config"],
  overrides?: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>>,
) {
  const providers: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>> = {
    ...(overrides ?? {}),
  };
  if (config.enabled) {
    if (config.tavilyApiKey && !providers.tavily) {
      providers.tavily = createTavilySearchProvider({ apiKey: config.tavilyApiKey, timeoutMs: config.timeoutMs });
    }
    if (config.deepseekApiKey && !providers.deepseek) {
      providers.deepseek = createDeepSeekSearchProvider({
        apiKey: config.deepseekApiKey,
        baseUrl: config.deepseekBaseUrl,
        timeoutMs: config.timeoutMs,
      });
    }
  }
  return providers;
}

/**
 * Production student-path runtime. Persistent ledger/cache/quota via 076 RPCs.
 * When search is disabled, stub stores that refuse every reservation (fail closed).
 */
export function buildTutorExternalRuntime(
  env: Record<string, string | undefined> = process.env,
  overrides?: Partial<TutorExternalRuntime>,
): TutorExternalRuntime {
  const config = overrides?.config ?? parseTutorExternalSearchConfig(env);
  const providers = providersFor(config, overrides?.providers);

  if (overrides?.budget && overrides?.cache && overrides?.quota) {
    return { config, providers, budget: overrides.budget, cache: overrides.cache, quota: overrides.quota };
  }

  if (!config.enabled) {
    return {
      config,
      providers,
      budget: createClosedBudgetStore(),
      cache: createMemoryExternalCacheStore(),
      quota: createMemoryProviderQuotaStore(),
    };
  }

  const admin = createSupabaseAdminClient();
  const persistent = createTutorExternalPersistentStores(admin, config);
  return {
    config,
    providers,
    budget: overrides?.budget ?? persistent.budget,
    cache: overrides?.cache ?? persistent.cache,
    quota: overrides?.quota ?? persistent.quota,
  };
}

function createClosedBudgetStore(): TutorExternalBudgetStore {
  return {
    async reserve() {
      return { ok: false, reason: "unavailable" };
    },
    async markDispatched() {
      throw new Error("external_search_disabled");
    },
    async complete() {},
    async markUncertain() {},
    async fail() {},
    async counts() {
      return { studentDay: 0, appDay: 0, month: 0 };
    },
  };
}
