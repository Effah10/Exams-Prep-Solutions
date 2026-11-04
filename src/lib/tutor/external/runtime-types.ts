import type { TutorExternalSearchConfig } from "./config.ts";
import type { fetchTrustedPage } from "./ssrf.ts";
import type {
  TutorExternalBudgetStore,
  TutorExternalCacheStore,
  TutorExternalProviderQuotaStore,
  TutorExternalSearchProvider,
  TutorExternalSearchProviderId,
} from "./types.ts";

export type TutorExternalRuntime = {
  config: TutorExternalSearchConfig;
  providers: Partial<Record<TutorExternalSearchProviderId, TutorExternalSearchProvider>>;
  budget: TutorExternalBudgetStore;
  cache: TutorExternalCacheStore;
  quota: TutorExternalProviderQuotaStore;
  /** Test seam; production omits this and uses fetchTrustedPage. */
  fetchPage?: typeof fetchTrustedPage;
};
