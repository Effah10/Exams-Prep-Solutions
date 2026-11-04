/**
 * In-memory Stage B2 runtime for unit tests only.
 * The real student path uses buildTutorExternalRuntime (Supabase 076 stores).
 */

import type { TutorExternalSearchConfig } from "./config.ts";
import {
  createMemoryExternalBudgetStore,
  createMemoryExternalCacheStore,
  createMemoryProviderQuotaStore,
} from "./memory-store.ts";
import type { TutorExternalRuntime } from "./runtime-types.ts";
import type { TutorExternalSearchProvider, TutorExternalSearchProviderId } from "./types.ts";

export function createIsolatedExternalRuntime(input: {
  config: Extract<TutorExternalSearchConfig, { enabled: true }>;
  providers: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>>;
}): TutorExternalRuntime {
  return {
    config: input.config,
    providers: input.providers,
    budget: createMemoryExternalBudgetStore({
      studentDayLimit: input.config.studentDayLimit,
      appDayLimit: input.config.appDayLimit,
      monthLimit: input.config.monthLimit,
    }),
    cache: createMemoryExternalCacheStore(),
    quota: createMemoryProviderQuotaStore(),
  };
}
