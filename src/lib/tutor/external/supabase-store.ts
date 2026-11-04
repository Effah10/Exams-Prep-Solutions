/**
 * Persistent Stage B2 stores backed by migration 076 RPCs.
 * Used by the real student ask path. Unit tests keep the in-memory stores.
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { TutorExternalSearchConfig } from "./config.ts";
import type {
  TutorExternalBudgetStore,
  TutorExternalCacheStore,
  TutorExternalProviderQuotaStore,
  TutorExternalSearchHit,
  TutorExternalSearchProviderId,
} from "./types.ts";

function asRecord(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function parseHits(value: unknown): TutorExternalSearchHit[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = asRecord(item);
    if (!row || typeof row.url !== "string") return [];
    const provider =
      row.provider === "tavily" || row.provider === "deepseek" || row.provider === "fake" ? row.provider : "tavily";
    return [
      {
        url: row.url,
        title: typeof row.title === "string" ? row.title : "",
        snippet: typeof row.snippet === "string" ? row.snippet : "",
        summary: typeof row.summary === "string" ? row.summary : "",
        content: typeof row.content === "string" ? row.content : "",
        publishedAt: typeof row.publishedAt === "string" ? row.publishedAt : null,
        provider,
      },
    ];
  });
}

export function createSupabaseExternalBudgetStore(
  admin: SupabaseClient,
  limits: Pick<Extract<TutorExternalSearchConfig, { enabled: true }>, "studentDayLimit" | "appDayLimit" | "monthLimit">,
): TutorExternalBudgetStore {
  return {
    async reserve(scope) {
      try {
        const { data, error } = await admin.rpc("tutor_external_reserve_search", {
          p_student_id: scope.studentId,
          p_operation_id: scope.operationId,
          p_day_key: scope.dayKey,
          p_month_key: scope.monthKey,
          p_student_day_limit: limits.studentDayLimit,
          p_app_day_limit: limits.appDayLimit,
          p_month_limit: limits.monthLimit,
        });
        if (error) return { ok: false, reason: "unavailable" };
        const row = asRecord(data);
        if (row?.ok === true && typeof row.reservationId === "string") {
          return { ok: true, reservationId: row.reservationId, cacheEligible: row.cacheEligible !== false };
        }
        const reason = row?.reason;
        if (
          reason === "student_day_limit" ||
          reason === "app_day_limit" ||
          reason === "month_limit" ||
          reason === "operation_exists" ||
          reason === "busy"
        ) {
          return { ok: false, reason };
        }
        return { ok: false, reason: "unavailable" };
      } catch {
        return { ok: false, reason: "unavailable" };
      }
    },
    async markDispatched(reservationId, provider) {
      const { error } = await admin.rpc("tutor_external_mark_search_dispatched", {
        p_reservation_id: reservationId,
        p_provider: provider,
      });
      if (error) throw new Error(error.message || "TUTOR_INVALID");
    },
    async complete(reservationId, meta) {
      const { error } = await admin.rpc("tutor_external_complete_search", {
        p_reservation_id: reservationId,
        p_provider: meta.provider,
        p_cache_hit: meta.cacheHit,
      });
      if (error) throw new Error(error.message || "unavailable");
    },
    async markUncertain(reservationId, provider) {
      const { error } = await admin.rpc("tutor_external_mark_search_uncertain", {
        p_reservation_id: reservationId,
        p_provider: provider,
      });
      if (error) throw new Error(error.message || "unavailable");
    },
    async fail(reservationId, meta) {
      const { error } = await admin.rpc("tutor_external_fail_search", {
        p_reservation_id: reservationId,
        p_provider: meta.provider,
        p_cache_hit: meta.cacheHit,
      });
      if (error) throw new Error(error.message || "unavailable");
    },
    async counts(scope) {
      const { data, error } = await admin.rpc("tutor_external_search_counts", {
        p_student_id: scope.studentId,
        p_day_key: scope.dayKey,
        p_month_key: scope.monthKey,
      });
      if (error) throw new Error(error.message || "unavailable");
      const row = asRecord(data);
      return {
        studentDay: typeof row?.studentDay === "number" ? row.studentDay : 0,
        appDay: typeof row?.appDay === "number" ? row.appDay : 0,
        month: typeof row?.month === "number" ? row.month : 0,
      };
    },
  };
}

export function createSupabaseExternalCacheStore(admin: SupabaseClient): TutorExternalCacheStore {
  return {
    async get(key) {
      const { data, error } = await admin.rpc("tutor_external_cache_get", { p_cache_key: key });
      if (error || data == null) return null;
      const row = asRecord(data);
      if (!row) return null;
      const provider =
        row.provider === "tavily" || row.provider === "deepseek" || row.provider === "fake"
          ? (row.provider as TutorExternalSearchProviderId)
          : null;
      if (!provider || typeof row.domainPolicyVersion !== "string" || typeof row.expiresAt !== "number") return null;
      return {
        hits: parseHits(row.hits),
        provider,
        domainPolicyVersion: row.domainPolicyVersion,
        expiresAt: row.expiresAt,
      };
    },
    async set(key, entry) {
      const { error } = await admin.rpc("tutor_external_cache_set", {
        p_cache_key: key,
        p_hits: entry.hits,
        p_provider: entry.provider,
        p_domain_policy_version: entry.domainPolicyVersion,
        p_expires_at: new Date(entry.expiresAt).toISOString(),
      });
      if (error) throw new Error(error.message || "unavailable");
    },
  };
}

export function createSupabaseProviderQuotaStore(admin: SupabaseClient): TutorExternalProviderQuotaStore {
  return {
    async isFreeExhausted(provider) {
      const { data, error } = await admin.rpc("tutor_external_quota_is_free_exhausted", { p_provider: provider });
      if (error) throw new Error(error.message || "unavailable");
      return data === true;
    },
    async markFreeExhausted(provider) {
      const { error } = await admin.rpc("tutor_external_quota_mark_free_exhausted", { p_provider: provider });
      if (error) throw new Error(error.message || "unavailable");
    },
    async markFreeRenewed(provider) {
      const { error } = await admin.rpc("tutor_external_quota_mark_free_renewed", { p_provider: provider });
      if (error) throw new Error(error.message || "unavailable");
    },
    async addSpend(provider, usd, monthKey) {
      const { error } = await admin.rpc("tutor_external_quota_add_spend", {
        p_provider: provider,
        p_usd: usd,
        p_month_key: monthKey,
      });
      if (error) throw new Error(error.message || "unavailable");
    },
    async spendUsd(provider, monthKey) {
      const { data, error } = await admin.rpc("tutor_external_quota_spend_usd", {
        p_provider: provider,
        p_month_key: monthKey,
      });
      if (error) throw new Error(error.message || "unavailable");
      return typeof data === "number" ? data : Number(data) || 0;
    },
  };
}

export type TutorExternalPersistentStores = {
  budget: TutorExternalBudgetStore;
  cache: TutorExternalCacheStore;
  quota: TutorExternalProviderQuotaStore;
};

export function createTutorExternalPersistentStores(
  admin: SupabaseClient,
  config: Extract<TutorExternalSearchConfig, { enabled: true }>,
): TutorExternalPersistentStores {
  return {
    budget: createSupabaseExternalBudgetStore(admin, config),
    cache: createSupabaseExternalCacheStore(admin),
    quota: createSupabaseProviderQuotaStore(admin),
  };
}
