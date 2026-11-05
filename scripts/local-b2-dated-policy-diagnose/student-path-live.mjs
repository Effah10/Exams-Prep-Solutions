/**
 * Same orchestration as the student exam_policy path: persistent cache + Tavily provider
 * + official page/PDF fetch. Uses existing gh-waec-v2 cache when present (no paid search).
 */
import { randomUUID } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const line of readFileSync(join(root, ".env.local"), "utf8").split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z0-9_]+)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    value = value.slice(1, -1);
  }
  if (process.env[match[1]] == null || process.env[match[1]] === "") process.env[match[1]] = value;
}

const { parseTutorExternalSearchConfig } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/config.ts")).href
);
const { runExamPolicyExternalSearch } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/search.ts")).href
);
const { createTavilySearchProvider } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/providers/tavily.ts")).href
);
const { createMemoryExternalBudgetStore, createMemoryProviderQuotaStore } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/memory-store.ts")).href
);
const { TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX } = await import(
  pathToFileURL(join(root, "src/lib/tutor/student/ask.ts")).href
);

const config = parseTutorExternalSearchConfig(process.env);
if (!config.enabled) {
  console.log(JSON.stringify({ error: "external_disabled" }));
  process.exit(1);
}

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

/** Mirror persistent cache get/set used by the student path (table tutor_external_search_cache). */
const cache = {
  async get(key) {
    const { data, error } = await admin
      .from("tutor_external_search_cache")
      .select("hits,provider,domain_policy_version,expires_at")
      .eq("cache_key", key)
      .maybeSingle();
    if (error || !data) return null;
    if (data.expires_at && new Date(data.expires_at).getTime() < Date.now()) return null;
    return {
      hits: Array.isArray(data.hits) ? data.hits : [],
      provider: data.provider,
      domainPolicyVersion: data.domain_policy_version,
      expiresAt: data.expires_at ? new Date(data.expires_at).getTime() : Date.now() + 3600_000,
    };
  },
  async set(key, entry) {
    await admin.from("tutor_external_search_cache").upsert({
      cache_key: key,
      hits: entry.hits,
      provider: entry.provider,
      domain_policy_version: entry.domainPolicyVersion,
      expires_at: new Date(entry.expiresAt).toISOString(),
    });
  },
};

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";

const outcome = await runExamPolicyExternalSearch({
  studentId: process.env.STUDENT_TUTOR_ALLOWLIST,
  operationId: randomUUID(),
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId: "11111111-1111-4111-8111-111111111111",
  config,
  providers: {
    tavily: createTavilySearchProvider({ apiKey: config.tavilyApiKey, timeoutMs: config.timeoutMs }),
  },
  // Diagnostic reservation uses memory so we do not disturb the live student day ledger.
  budget: createMemoryExternalBudgetStore({
    studentDayLimit: config.studentDayLimit,
    appDayLimit: config.appDayLimit,
    monthLimit: config.monthLimit,
  }),
  cache,
  quota: createMemoryProviderQuotaStore(),
  fetchPages: true,
});

const out = {
  hashPrefix: TUTOR_EXAM_POLICY_QUESTION_HASH_PREFIX,
  deepseekFallback: config.deepseekFallbackEnabled,
  maxBytes: config.maxBytes,
  domainPolicyVersion: config.domainPolicyVersion,
  status: outcome.status,
  reason: outcome.status === "insufficient_evidence" ? outcome.reason : null,
  cacheHit: outcome.cacheHit,
  searchCalled: outcome.searchCalled,
  provider: outcome.provider,
  diagnostics: outcome.diagnostics,
  citations:
    outcome.status === "verified_external"
      ? outcome.citations.map((c) => ({ url: c.url, title: c.title, excerpt: c.excerpt.slice(0, 240) }))
      : [],
  evidenceHasSpecialWarning:
    outcome.status === "verified_external" ? /SPECIAL WARNING ON MOBILE PHONES/i.test(outcome.evidenceText) : false,
  evidenceHasHallBan:
    outcome.status === "verified_external"
      ? /mobile phones be brought into the examination hall/i.test(outcome.evidenceText)
      : false,
};
writeFileSync(join(dirname(fileURLToPath(import.meta.url)), "student-path-live-out.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
