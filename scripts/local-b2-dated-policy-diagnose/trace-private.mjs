/**
 * Read-only trace for the private-candidates 2026 mobile-phone question.
 * No secrets, no student IDs, no paid calls.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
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

const { classifyTutorQuestion } = await import(pathToFileURL(join(root, "src/lib/tutor/answer/modes.ts")).href);
const { parseExamScopeFromQuestion } = await import(pathToFileURL(join(root, "src/lib/tutor/external/period.ts")).href);
const { TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION } = await import(
  pathToFileURL(join(root, "src/lib/tutor/external/policy.ts")).href
);
const { parseTutorExternalSearchConfig } = await import(pathToFileURL(join(root, "src/lib/tutor/external/config.ts")).href);

const question =
  "For Ghana WASSCE private candidates in 2026, what are the official rules about taking mobile phones into the examination hall?";
const subjectId = "11111111-1111-4111-8111-111111111111";
const studentId = env.STUDENT_TUTOR_ALLOWLIST;
const lower = question.toLocaleLowerCase("en");
const hashV1 = createHash("sha256").update(`b2-exam-policy-v1:${lower}`).digest("hex");
const hashV2 = createHash("sha256").update(`b2-exam-policy-v2:${lower}`).digest("hex");
const plain = createHash("sha256").update(lower).digest("hex");

const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const externalConfig = parseTutorExternalSearchConfig(process.env);
const scope = parseExamScopeFromQuestion({
  question,
  countryCode: "GH",
  curriculumCode: "wassce",
  subjectId,
});

const ledger = await admin
  .from("tutor_external_search_ledger")
  .select("status,provider,cache_hit,day_key,created_at,operation_id")
  .eq("student_id", studentId)
  .order("created_at", { ascending: false })
  .limit(15);

const cache = await admin
  .from("tutor_external_search_cache")
  .select("cache_key,provider,domain_policy_version,expires_at,created_at,hits")
  .order("created_at", { ascending: false })
  .limit(20);

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

const cacheRows = (cache.data ?? []).map((row) => {
  const hits = Array.isArray(row.hits) ? row.hits : [];
  return {
    provider: row.provider,
    domainPolicyVersion: row.domain_policy_version,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    hitCount: hits.length,
    urls: hits.map((h) => (typeof h?.url === "string" ? h.url.split("?")[0] : null)).filter(Boolean),
    hosts: hits.map((h) => hostOf(h?.url)).filter(Boolean),
    contentLens: hits.map((h) => (typeof h?.content === "string" ? h.content.length : 0)),
    hasTargetPdf: hits.some((h) => typeof h?.url === "string" && h.url.includes("UPDATED-2026-PC-2-REG")),
  };
});

// student_tutor_ai_runs is revoked from service_role — use RPC if available
const rpcNames = ["student_tutor_read_run", "admin_list_tutor_runs"];
const rpcProbe = {};
for (const name of rpcNames) {
  const probe = await admin.rpc(name, {});
  rpcProbe[name] = { error: probe.error?.message ?? null };
}

console.log(
  JSON.stringify(
    {
      classification: classifyTutorQuestion(question, subjectId),
      scope: {
        period: scope.examinationPeriod,
        category: scope.candidateCategory,
        qualification: scope.qualification,
        unclear: scope.unclearReason,
      },
      diskPolicyVersion: TUTOR_EXTERNAL_DOMAIN_POLICY_VERSION,
      externalEnabled: externalConfig.enabled === true,
      deepseekFallback: externalConfig.enabled ? externalConfig.deepseekFallbackEnabled : null,
      hashes: {
        plainPrefix: plain.slice(0, 12),
        v1Prefix: hashV1.slice(0, 12),
        v2Prefix: hashV2.slice(0, 12),
      },
      ledgerError: ledger.error?.message ?? null,
      ledger: (ledger.data ?? []).map((row) => ({
        status: row.status,
        provider: row.provider,
        cacheHit: row.cache_hit,
        dayKey: row.day_key,
        createdAt: row.created_at,
        opPrefix: String(row.operation_id).slice(0, 8),
      })),
      cacheError: cache.error?.message ?? null,
      cacheRows,
      rpcProbe,
    },
    null,
    2,
  ),
);
