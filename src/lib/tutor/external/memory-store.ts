/**
 * In-memory budget, cache and provider-quota stores for mocked unit tests only.
 * The real student path uses migration 076 Supabase RPCs.
 */

import { createHash } from "node:crypto";
import { randomUUID } from "node:crypto";

import type {
  TutorExternalBudgetStore,
  TutorExternalCacheEntry,
  TutorExternalCacheStore,
  TutorExternalLedgerStatus,
  TutorExternalProviderQuotaStore,
  TutorExternalSearchProviderId,
} from "./types.ts";

type LedgerRow = {
  id: string;
  studentId: string;
  operationId: string;
  dayKey: string;
  monthKey: string;
  status: TutorExternalLedgerStatus;
  provider: TutorExternalSearchProviderId | null;
  cacheHit: boolean;
  chargeState: "none" | "confirmed" | "uncertain";
};

export function utcDayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}

export function utcMonthKey(date = new Date()) {
  return date.toISOString().slice(0, 7);
}

const ACTIVE: ReadonlySet<TutorExternalLedgerStatus> = new Set(["reserved", "dispatched", "completed", "uncertain"]);

export function createMemoryExternalBudgetStore(limits: {
  studentDayLimit: number;
  appDayLimit: number;
  monthLimit: number;
}): TutorExternalBudgetStore & { rows: LedgerRow[] } {
  const rows: LedgerRow[] = [];
  const locks = new Map<string, Promise<unknown>>();

  async function withLock<T>(key: string, work: () => Promise<T>): Promise<T> {
    const prior = locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    locks.set(
      key,
      prior.then(() => gate),
    );
    await prior;
    try {
      return await work();
    } finally {
      release();
      if (locks.get(key) === gate) locks.delete(key);
    }
  }

  function active(predicate: (row: LedgerRow) => boolean) {
    return rows.filter((row) => ACTIVE.has(row.status) && !row.cacheHit && predicate(row));
  }

  return {
    rows,
    async reserve(scope) {
      return withLock("budget", async () => {
        if (rows.some((row) => row.operationId === scope.operationId && ACTIVE.has(row.status))) {
          return { ok: false, reason: "operation_exists" };
        }
        const studentDay = active((row) => row.studentId === scope.studentId && row.dayKey === scope.dayKey).length;
        if (studentDay >= limits.studentDayLimit) return { ok: false, reason: "student_day_limit" };
        const appDay = active((row) => row.dayKey === scope.dayKey).length;
        if (appDay >= limits.appDayLimit) return { ok: false, reason: "app_day_limit" };
        const month = active((row) => row.monthKey === scope.monthKey).length;
        if (month >= limits.monthLimit) return { ok: false, reason: "month_limit" };
        const id = randomUUID();
        rows.push({
          id,
          studentId: scope.studentId,
          operationId: scope.operationId,
          dayKey: scope.dayKey,
          monthKey: scope.monthKey,
          status: "reserved",
          provider: null,
          cacheHit: false,
          chargeState: "none",
        });
        return { ok: true, reservationId: id, cacheEligible: true };
      });
    },
    async markDispatched(reservationId, provider) {
      const row = rows.find((item) => item.id === reservationId);
      if (!row || row.status !== "reserved") throw new Error("TUTOR_INVALID");
      row.status = "dispatched";
      row.provider = provider;
    },
    async complete(reservationId, meta) {
      const row = rows.find((item) => item.id === reservationId);
      if (!row) return;
      row.status = "completed";
      row.provider = meta.provider;
      row.cacheHit = meta.cacheHit;
      row.chargeState = "confirmed";
    },
    async markUncertain(reservationId, provider) {
      const row = rows.find((item) => item.id === reservationId);
      if (!row) return;
      // Never release — keep counting against budgets.
      row.status = "uncertain";
      row.provider = provider;
      row.chargeState = "uncertain";
    },
    async fail(reservationId, meta) {
      await this.complete(reservationId, meta);
    },
    async counts(scope) {
      return {
        studentDay: active((row) => row.studentId === scope.studentId && row.dayKey === scope.dayKey).length,
        appDay: active((row) => row.dayKey === scope.dayKey).length,
        month: active((row) => row.monthKey === scope.monthKey).length,
      };
    },
  };
}

export function createMemoryExternalCacheStore(): TutorExternalCacheStore & { map: Map<string, TutorExternalCacheEntry> } {
  const map = new Map<string, TutorExternalCacheEntry>();
  return {
    map,
    async get(key) {
      const entry = map.get(key);
      if (!entry) return null;
      if (entry.expiresAt <= Date.now()) {
        map.delete(key);
        return null;
      }
      return entry;
    },
    async set(key, entry) {
      map.set(key, entry);
    },
  };
}

export function createMemoryProviderQuotaStore(): TutorExternalProviderQuotaStore & {
  exhausted: Set<string>;
  spend: Map<string, number>;
} {
  const exhausted = new Set<string>();
  const spend = new Map<string, number>();
  return {
    exhausted,
    spend,
    async isFreeExhausted(provider) {
      return exhausted.has(provider);
    },
    async markFreeExhausted(provider) {
      exhausted.add(provider);
    },
    async markFreeRenewed(provider) {
      exhausted.delete(provider);
    },
    async addSpend(provider, usd, monthKey) {
      const key = `${provider}:${monthKey}`;
      spend.set(key, (spend.get(key) ?? 0) + usd);
    },
    async spendUsd(provider, monthKey) {
      return spend.get(`${provider}:${monthKey}`) ?? 0;
    },
  };
}

export function externalSearchCacheKey(input: {
  subjectId: string;
  countryCode: string;
  curriculumCode: string;
  qualification: string;
  examinationPeriod: number | null;
  candidateCategory: string | null;
  domainPolicyVersion: string;
  query: string;
  includeHosts: readonly string[];
}) {
  const material = [
    input.subjectId,
    input.countryCode,
    input.curriculumCode,
    input.qualification,
    input.examinationPeriod ?? "",
    input.candidateCategory ?? "",
    input.domainPolicyVersion,
    input.query.toLocaleLowerCase("en"),
    [...input.includeHosts].map((host) => host.toLocaleLowerCase("en")).sort().join(","),
  ].join("|");
  return createHash("sha256").update(material).digest("hex");
}
