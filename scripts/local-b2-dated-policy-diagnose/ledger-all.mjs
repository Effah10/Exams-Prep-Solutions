/**
 * Broader read-only ledger/cache inspection. No secrets or student IDs printed.
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const env = { ...process.env };
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (env[match[1]] == null || env[match[1]] === "") env[match[1]] = value;
}

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const dayKey = new Date().toISOString().slice(0, 10);
const studentId = env.STUDENT_TUTOR_ALLOWLIST;

const ledgerAll = await admin
  .from("tutor_external_search_ledger")
  .select("id,status,provider,cache_hit,day_key,month_key,created_at,updated_at,operation_id,student_id")
  .order("created_at", { ascending: false })
  .limit(20);

const ledgerToday = await admin
  .from("tutor_external_search_ledger")
  .select("id,status,provider,cache_hit,day_key,month_key,created_at,student_id")
  .eq("day_key", dayKey)
  .order("created_at", { ascending: false })
  .limit(20);

const cache = await admin
  .from("tutor_external_search_cache")
  .select("cache_key,provider,domain_policy_version,expires_at,created_at,hits")
  .order("created_at", { ascending: false })
  .limit(10);

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

console.log(
  JSON.stringify(
    {
      utcDayKey: dayKey,
      allowlistMatchLedgerToday: (ledgerToday.data ?? []).filter((r) => r.student_id === studentId).length,
      otherStudentsLedgerToday: (ledgerToday.data ?? []).filter((r) => r.student_id !== studentId).length,
      ledgerAllError: ledgerAll.error?.message ?? null,
      ledgerAll: (ledgerAll.data ?? []).map((row) => ({
        status: row.status,
        provider: row.provider,
        cacheHit: row.cache_hit,
        dayKey: row.day_key,
        monthKey: row.month_key,
        createdAt: row.created_at,
        studentMatch: row.student_id === studentId,
        opPrefix: typeof row.operation_id === "string" ? row.operation_id.slice(0, 8) : null,
      })),
      ledgerTodayError: ledgerToday.error?.message ?? null,
      ledgerToday: (ledgerToday.data ?? []).map((row) => ({
        status: row.status,
        provider: row.provider,
        cacheHit: row.cache_hit,
        dayKey: row.day_key,
        createdAt: row.created_at,
        studentMatch: row.student_id === studentId,
      })),
      cacheError: cache.error?.message ?? null,
      cache: (cache.data ?? []).map((row) => {
        const hits = Array.isArray(row.hits) ? row.hits : [];
        return {
          provider: row.provider,
          domainPolicyVersion: row.domain_policy_version,
          expiresAt: row.expires_at,
          createdAt: row.created_at,
          cacheKeyPrefix: typeof row.cache_key === "string" ? row.cache_key.slice(0, 16) : null,
          hitCount: hits.length,
          hosts: hits.map((hit) => hostOf(hit?.url)).filter(Boolean),
          urls: hits.map((hit) => (typeof hit?.url === "string" ? hit.url.split("?")[0] : null)).filter(Boolean),
          contentLens: hits.map((hit) => (typeof hit?.content === "string" ? hit.content.length : 0)),
          titleLens: hits.map((hit) => (typeof hit?.title === "string" ? hit.title.length : 0)),
          snippetLens: hits.map((hit) => (typeof hit?.snippet === "string" ? hit.snippet.length : 0)),
        };
      }),
    },
    null,
    2,
  ),
);
